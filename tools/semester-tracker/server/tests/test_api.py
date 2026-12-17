"""API tests against a real PostgreSQL (TEST_PG_ADMIN_URL), logged in as the restricted API role."""

import copy
import json
import logging
import threading
from typing import Any

import psycopg
import pytest
from fastapi.testclient import TestClient

from tracker_api.app import create_app
from tracker_api.db import create_pool

from .conftest import APP_PW, AUTH, TOKEN, make_settings

pytestmark = pytest.mark.db


def put(client: TestClient, version: int, state: Any, **kw: Any) -> Any:
    return client.put("/api/state", json={"version": version, "state": state}, headers=AUTH, **kw)


# ---------- happy path ----------


def test_health(client: TestClient) -> None:
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok"}


def test_empty_then_save_then_load_round_trips_exactly(client: TestClient, state: dict[str, Any]) -> None:
    r = client.get("/api/state", headers=AUTH)
    assert r.status_code == 200
    assert r.json() == {"version": 0, "state": None}

    r = put(client, 0, state)
    assert r.status_code == 200, r.text
    assert r.json() == {"version": 1}

    r = client.get("/api/state", headers=AUTH)
    assert r.json()["version"] == 1
    assert r.json()["state"] == state  # every field, order of lists, cells, optional activeWeeks


def test_successive_saves_increment_the_version(client: TestClient, state: dict[str, Any]) -> None:
    assert put(client, 0, state).json() == {"version": 1}
    state["semesters"][0]["modules"][0]["rows"][0]["cells"]["13"] = "done"
    assert put(client, 1, state).json() == {"version": 2}
    assert client.get("/api/state", headers=AUTH).json()["state"] == state


def test_saving_an_emptied_state_removes_everything(
    client: TestClient, state: dict[str, Any], owner_conn: psycopg.Connection
) -> None:
    put(client, 0, state)
    empty: dict[str, Any] = {**state, "activeSemesterId": None, "semesters": [], "templates": []}
    assert put(client, 1, empty).status_code == 200
    assert client.get("/api/state", headers=AUTH).json()["state"] == empty
    for table in ("modules", "module_rows", "cells", "vornote_parts", "template_rows"):
        assert owner_conn.execute(f"SELECT count(*) FROM {table}").fetchone() == (0,)


# ---------- conflicts ----------


def test_stale_version_is_a_conflict_and_changes_nothing(client: TestClient, state: dict[str, Any]) -> None:
    put(client, 0, state)
    other = copy.deepcopy(state)
    other["semesters"][0]["name"] = "Überschrieben"
    r = put(client, 0, other)
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "version_conflict"
    assert r.json()["error"]["current_version"] == 1
    assert client.get("/api/state", headers=AUTH).json()["state"] == state


def test_concurrent_saves_with_the_same_base_one_wins(
    database: dict[str, Any], clean_db: None, state: dict[str, Any]
) -> None:
    with TestClient(create_app(make_settings(database))) as c:
        results: list[int] = []
        barrier = threading.Barrier(4)

        def worker(i: int) -> None:
            s = copy.deepcopy(state)
            s["semesters"][0]["name"] = f"Gerät {i}"
            barrier.wait()
            results.append(put(c, 0, s).status_code)

        threads = [threading.Thread(target=worker, args=(i,)) for i in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        assert sorted(results) == [200, 409, 409, 409]
        assert c.get("/api/state", headers=AUTH).json()["version"] == 1


# ---------- auth ----------


@pytest.mark.parametrize(
    "headers",
    [
        {},
        {"Authorization": "Bearer wrong"},
        {"Authorization": f"Basic {TOKEN}"},
        {"Authorization": TOKEN},
        {"Authorization": f"Bearer {TOKEN}x"},
    ],
)
def test_requests_without_the_right_token_are_rejected(client: TestClient, headers: dict[str, str]) -> None:
    for method in ("get", "put"):
        r = getattr(client, method)("/api/state", headers=headers)
        assert r.status_code == 401
        assert r.json()["error"]["code"] == "unauthorized"
        assert r.headers["www-authenticate"] == "Bearer"


def test_unauthenticated_put_does_not_parse_or_store(client: TestClient, state: dict[str, Any]) -> None:
    r = client.put("/api/state", json={"version": 0, "state": state})
    assert r.status_code == 401
    assert client.get("/api/state", headers=AUTH).json()["version"] == 0


def test_repeated_failures_are_throttled_even_for_the_right_token(database: dict[str, Any], clean_db: None) -> None:
    with TestClient(create_app(make_settings(database, auth_max_failures=3, auth_window_s=60))) as c:
        for _ in range(3):
            assert c.get("/api/state", headers={"Authorization": "Bearer nope"}).status_code == 401
        r = c.get("/api/state", headers=AUTH)
        assert r.status_code == 429
        assert int(r.headers["retry-after"]) > 0


# ---------- bad input ----------


def test_invalid_state_is_422_with_details_but_no_echoed_input(client: TestClient, state: dict[str, Any]) -> None:
    marker = "SECRET-MARKER-123"
    state["semesters"][0]["modules"][0]["kuerzel"] = marker
    state["semesters"][0]["modules"][0]["rows"][0]["cells"]["99"] = "done"
    r = put(client, 0, state)
    assert r.status_code == 422
    body = r.json()["error"]
    assert body["code"] == "invalid_request"
    assert body["details"] and all(set(d) == {"loc", "msg"} for d in body["details"])
    assert marker not in r.text
    assert client.get("/api/state", headers=AUTH).json()["version"] == 0


@pytest.mark.parametrize("raw", [b"{", b"[]", b'{"version": -1, "state": null}', b'{"version": "1"}', b"null"])
def test_malformed_bodies_are_422(client: TestClient, raw: bytes) -> None:
    r = client.put("/api/state", content=raw, headers={**AUTH, "Content-Type": "application/json"})
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "invalid_request"


def test_wrong_content_type_is_415(client: TestClient, state: dict[str, Any]) -> None:
    r = client.put(
        "/api/state", content=json.dumps({"version": 0, "state": state}), headers={**AUTH, "Content-Type": "text/plain"}
    )
    assert r.status_code == 415


def test_oversized_body_is_413(database: dict[str, Any], clean_db: None) -> None:
    with TestClient(create_app(make_settings(database, max_body_bytes=2048))) as c:
        r = c.put(
            "/api/state", content=b'{"x": "' + b"a" * 5000 + b'"}', headers={**AUTH, "Content-Type": "application/json"}
        )
        assert r.status_code == 413
        assert r.json()["error"]["code"] == "payload_too_large"

        def chunks() -> Any:  # no Content-Length: limit enforced while streaming
            for _ in range(10):
                yield b"a" * 1000

        r = c.put("/api/state", content=chunks(), headers={**AUTH, "Content-Type": "application/json"})
        assert r.status_code == 413


def test_unknown_route_and_method(client: TestClient) -> None:
    assert client.get("/api/nope", headers=AUTH).json()["error"]["code"] == "not_found"
    assert client.delete("/api/state", headers=AUTH).status_code == 405


def test_docs_are_disabled_by_default(client: TestClient) -> None:
    assert client.get("/api/docs").status_code == 404
    assert client.get("/api/openapi.json").status_code == 404


# ---------- headers, CORS ----------


def test_security_headers_and_request_id(client: TestClient) -> None:
    r = client.get("/api/state", headers={**AUTH, "X-Request-ID": "abc12345-from-client"})
    assert r.headers["x-request-id"] == "abc12345-from-client"
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["cache-control"] == "no-store"
    assert "default-src 'none'" in r.headers["content-security-policy"]
    # Unsafe ids (log injection) are replaced.
    r = client.get("/api/state", headers={**AUTH, "X-Request-ID": "evil\nid with spaces"})
    assert r.headers["x-request-id"] != "evil\nid with spaces" and len(r.headers["x-request-id"]) == 32


def test_error_bodies_carry_the_request_id(client: TestClient) -> None:
    r = client.get("/api/state", headers={"X-Request-ID": "req-00000001"})
    assert r.json()["error"]["request_id"] == "req-00000001"


def test_cors_allows_only_configured_origins(client: TestClient) -> None:
    pre = {"Access-Control-Request-Method": "PUT", "Access-Control-Request-Headers": "authorization,content-type"}
    ok = client.options("/api/state", headers={"Origin": "https://example.github.io", **pre})
    assert ok.status_code == 200
    assert ok.headers["access-control-allow-origin"] == "https://example.github.io"
    assert "access-control-allow-credentials" not in ok.headers
    bad = client.options("/api/state", headers={"Origin": "https://evil.example", **pre})
    assert "access-control-allow-origin" not in bad.headers
    # Error responses also carry CORS headers, so the browser can read them.
    r = client.get("/api/state", headers={"Origin": "https://example.github.io"})
    assert r.status_code == 401
    assert r.headers["access-control-allow-origin"] == "https://example.github.io"


# ---------- history ----------


def test_history_keeps_the_last_n_versions(
    database: dict[str, Any], clean_db: None, state: dict[str, Any], owner_conn: psycopg.Connection
) -> None:
    with TestClient(create_app(make_settings(database, history_keep=2))) as c:
        for v in range(3):
            assert put(c, v, state).status_code == 200
    rows = owner_conn.execute("SELECT version, state FROM state_history ORDER BY version").fetchall()
    assert [r[0] for r in rows] == [2, 3]
    assert rows[-1][1] == state


# ---------- failures ----------


def test_database_down_gives_503(database: dict[str, Any], clean_db: None) -> None:
    settings = make_settings({**database, "db_port": 1}, db_connect_timeout_s=1)
    with TestClient(create_app(settings, pool_factory=lambda s: create_pool(s, min_size=1, max_size=1))) as c:
        r = c.get("/api/state", headers=AUTH)
        assert r.status_code == 503
        assert r.json()["error"]["code"] == "database_unavailable"
        assert c.get("/api/health").status_code == 503


def test_unexpected_error_is_500_without_details_and_logged_once(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    def boom(_: Any) -> Any:
        raise RuntimeError("internal detail: SELECT secret FROM x")

    monkeypatch.setattr("tracker_api.app.load_state", boom)
    with caplog.at_level(logging.INFO):
        r = client.get("/api/state", headers=AUTH)
    assert r.status_code == 500
    assert r.json()["error"]["code"] == "internal_error"
    assert "secret" not in r.text
    tracebacks = [rec for rec in caplog.records if rec.exc_info]
    assert len(tracebacks) == 1
    assert tracebacks[0].getMessage() == "unhandled error"


def test_token_never_appears_in_logs(
    client: TestClient, state: dict[str, Any], caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.DEBUG):
        client.get("/api/state", headers=AUTH)
        put(client, 0, state)
        client.get("/api/state", headers={"Authorization": "Bearer wrong-token-value"})
    text = "\n".join(f"{r.getMessage()} {r.__dict__}" for r in caplog.records)
    assert TOKEN not in text
    assert "wrong-token-value" not in text
    assert "Kurztest" not in text  # no state content either


# ---------- database permissions (defence in depth) ----------


def test_api_role_cannot_change_the_schema(database: dict[str, Any]) -> None:
    settings = make_settings(database)
    with psycopg.connect(settings.conninfo, autocommit=True) as conn:
        for stmt in (
            "CREATE TABLE tracker.x (a int)",
            "DROP TABLE cells",
            "CREATE TABLE public.x (a int)",
            "TRUNCATE cells",
            "ALTER TABLE cells DROP CONSTRAINT cells_check",
        ):
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                conn.execute(stmt)


def test_schema_rejects_a_cell_that_does_not_match_its_row(
    client: TestClient, state: dict[str, Any], database: dict[str, Any]
) -> None:
    put(client, 0, state)
    with psycopg.connect(make_settings(database).conninfo) as conn:
        row_pk = conn.execute("SELECT pk FROM module_rows WHERE type = 'check' LIMIT 1").fetchone()
        assert row_pk is not None
        with pytest.raises(psycopg.errors.CheckViolation):
            conn.execute("INSERT INTO cells (row_pk, row_type, week, grade) VALUES (%s, 'check', 40, 5)", row_pk)
        conn.rollback()
        with pytest.raises(psycopg.errors.ForeignKeyViolation):
            conn.execute("INSERT INTO cells (row_pk, row_type, week, grade) VALUES (%s, 'grade', 40, 5)", row_pk)


def test_wrong_db_password_fails_cleanly(database: dict[str, Any]) -> None:
    assert APP_PW != "wrong"
    with pytest.raises(psycopg.OperationalError):
        psycopg.connect(make_settings(database, db_password="wrong").conninfo).close()

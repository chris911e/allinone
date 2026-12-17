"""Shared fixtures. DB tests need TEST_PG_ADMIN_URL (a superuser on a throwaway server); they create a fresh
database and the same roles as production (db/init/roles.sql.tpl), then log in as the restricted API role."""

import json
import os
import re
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg import sql

from tracker_api.app import create_app
from tracker_api.config import ApiSettings, DbSettings
from tracker_api.migrate import apply_migrations

ROOT = Path(__file__).resolve().parents[1]
TOKEN = "t" * 40
OWNER_PW = "owner-test-pw"
APP_PW = "app-test-pw"
TEST_DB = "tracker_test"


@pytest.fixture
def state() -> dict[str, Any]:
    """A real client state (generated from the client's seed data), see fixtures/state.json."""
    data: dict[str, Any] = json.loads((ROOT / "tests" / "fixtures" / "state.json").read_text())
    return data


def _render_roles_sql(conn: psycopg.Connection) -> str:
    """Substitute the psql variables of roles.sql.tpl the way psql would (quoted literal / identifier)."""
    text = (ROOT / "db" / "init" / "roles.sql.tpl").read_text()
    values = {
        ":'owner_pw'": sql.Literal(OWNER_PW),
        ":'app_pw'": sql.Literal(APP_PW),
        ':"dbname"': sql.Identifier(TEST_DB),
    }
    return re.sub(r":'owner_pw'|:'app_pw'|:\"dbname\"", lambda m: values[m.group(0)].as_string(conn), text)


@pytest.fixture(scope="session")
def pg_admin_url() -> str:
    url = os.environ.get("TEST_PG_ADMIN_URL")
    if not url:
        pytest.skip("TEST_PG_ADMIN_URL not set (see server/README.md)")
    return url


@pytest.fixture(scope="session")
def database(pg_admin_url: str) -> Iterator[dict[str, Any]]:
    """Fresh database with roles and migrations. Yields connection parameters."""
    with psycopg.connect(pg_admin_url, autocommit=True) as admin:
        admin.execute(sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(sql.Identifier(TEST_DB)))
        admin.execute("DROP ROLE IF EXISTS tracker_app")
        admin.execute("DROP ROLE IF EXISTS tracker_owner")
        admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(TEST_DB)))
        info = admin.info
        params: dict[str, Any] = {"db_host": info.host, "db_port": info.port, "db_name": TEST_DB}
    with psycopg.connect(pg_admin_url, dbname=TEST_DB, autocommit=True) as conn:
        conn.execute(sql.SQL(_render_roles_sql(conn)))  # built from a trusted file
    owner = DbSettings(**params, db_user="tracker_owner", db_password=OWNER_PW, db_sslmode="disable")
    with psycopg.connect(owner.conninfo, autocommit=True) as conn:
        apply_migrations(conn)
    yield params


@pytest.fixture
def owner_conn(database: dict[str, Any]) -> Iterator[psycopg.Connection]:
    owner = DbSettings(**database, db_user="tracker_owner", db_password=OWNER_PW, db_sslmode="disable")
    with psycopg.connect(owner.conninfo, autocommit=True) as conn:
        yield conn


@pytest.fixture
def clean_db(owner_conn: psycopg.Connection) -> None:
    owner_conn.execute(
        "DELETE FROM semesters; DELETE FROM templates; DELETE FROM state_history; UPDATE app_state SET version = 0"
    )


def make_settings(database: dict[str, Any], **overrides: Any) -> ApiSettings:
    values: dict[str, Any] = {
        **database,
        "db_user": "tracker_app",
        "db_password": APP_PW,
        "db_sslmode": "disable",
        "api_token": TOKEN,
        "cors_origins": "https://example.github.io,http://localhost:5173",
        "db_connect_timeout_s": 2,
    }
    values.update(overrides)
    return ApiSettings(**values)


@pytest.fixture
def client(database: dict[str, Any], clean_db: None) -> Iterator[TestClient]:
    with TestClient(create_app(make_settings(database))) as c:
        yield c


AUTH = {"Authorization": f"Bearer {TOKEN}"}

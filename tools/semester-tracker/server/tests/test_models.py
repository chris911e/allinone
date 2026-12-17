"""Validation of the state models and settings (no database)."""

import copy
import json
from typing import Any

import pytest
from pydantic import ValidationError

from tracker_api.config import ApiSettings
from tracker_api.models import SaveRequest, TrackerState
from tracker_api.security import FailedAuthLimiter


def validate(state: dict[str, Any]) -> TrackerState:
    return TrackerState.model_validate_json(json.dumps(state))


def test_real_client_state_is_valid_and_round_trips(state: dict[str, Any]) -> None:
    model = validate(state)
    assert model.model_dump(mode="json", by_alias=True, exclude_unset=True) == state


def mutate(state: dict[str, Any], fn: Any) -> dict[str, Any]:
    s = copy.deepcopy(state)
    fn(s)
    return s


def mod(s: dict[str, Any], kuerzel: str) -> Any:
    return next(m for m in s["semesters"][0]["modules"] if m["kuerzel"] == kuerzel)


BAD_CASES = {
    "unknown field": lambda s: s.update(evil=1),
    "unknown nested field": lambda s: mod(s, "GED").update(extra=True),
    "check cell holds a grade": lambda s: mod(s, "GED")["rows"][0]["cells"].update({"1": 5}),
    "grade cell holds done": lambda s: mod(s, "GED")["rows"][3]["cells"].update({"2": "done"}),
    "grade out of range": lambda s: mod(s, "GED")["rows"][3]["cells"].update({"2": 6.5}),
    "week 53": lambda s: mod(s, "GED")["rows"][0]["cells"].update({"53": "done"}),
    "non-canonical week key": lambda s: mod(s, "GED")["rows"][0]["cells"].update({"01": "done"}),
    "rule points to unknown row": lambda s: mod(s, "DB")["vornote"].update(rowId="nope"),
    "weighted rule without parts": lambda s: mod(s, "HM1")["vornote"].update(parts=[]),
    "bonus divisor 0": lambda s: mod(s, "GED")["vornote"].update(divisor=0),
    "duplicate row ids": lambda s: mod(s, "ADS")["rows"][1].update(id=mod(s, "ADS")["rows"][0]["id"]),
    "duplicate semester ids": lambda s: s["semesters"].append(copy.deepcopy(s["semesters"][0])),
    "dangling activeSemesterId": lambda s: s.update(activeSemesterId="missing"),
    "impossible date": lambda s: s["semesters"][0].update(startDate="2026-02-30"),
    "weeks out of range": lambda s: s["semesters"][0].update(weeks=31),
    "string instead of bool": lambda s: mod(s, "GED").update(archived="false"),
    "string instead of number": lambda s: mod(s, "GED").update(ects="4"),
    "bad color": lambda s: mod(s, "GED").update(color="red;"),
    "duplicate active weeks": lambda s: mod(s, "GED")["rows"][4].update(activeWeeks=[2, 2]),
    "newer schema": lambda s: s.update(schemaVersion=2),
    "empty label": lambda s: mod(s, "GED")["rows"][0].update(label=""),
    "huge label": lambda s: mod(s, "GED")["rows"][0].update(label="x" * 201),
    "deep template rule": lambda s: s["templates"][0]["vornote"].update(a={"b": {"c": {"d": {"e": 1}}}}),
    "threshold out of range": lambda s: s["settings"]["thresholds"].update(good=7),
    "weight out of range": lambda s: mod(s, "DB")["pruefung"].update(gewichtVornote=1.5),
}


@pytest.mark.parametrize("case", list(BAD_CASES))
def test_rejects_invalid_state(state: dict[str, Any], case: str) -> None:
    with pytest.raises(ValidationError):
        validate(mutate(state, BAD_CASES[case]))


def test_rejects_nan_and_infinity(state: dict[str, Any]) -> None:
    raw = json.dumps({"version": 0, "state": state}).replace('"ects": 4.0', '"ects": NaN', 1)
    raw = raw.replace('"ects": 4,', '"ects": NaN,', 1)
    assert "NaN" in raw
    with pytest.raises(ValidationError):
        SaveRequest.model_validate_json(raw)


def test_integers_are_accepted_for_floats(state: dict[str, Any]) -> None:
    s = mutate(state, lambda s: mod(s, "GED")["rows"][3]["cells"].update({"2": 6}))
    assert validate(s)


@pytest.mark.parametrize("token", ["short", "x" * 31, "with space " + "x" * 40, "ü" * 40])
def test_weak_tokens_are_refused(token: str) -> None:
    with pytest.raises(ValidationError):
        ApiSettings(db_user="u", db_password="p", api_token=token)


@pytest.mark.parametrize("origins", ["*", "http://evil.example", "ftp://x"])
def test_bad_cors_origins_are_refused(origins: str) -> None:
    with pytest.raises(ValidationError):
        ApiSettings(db_user="u", db_password="p", api_token="x" * 40, cors_origins=origins)


def test_cors_origins_are_split_and_normalized() -> None:
    s = ApiSettings(
        db_user="u", db_password="p", api_token="x" * 40, cors_origins=" https://a.github.io/ , http://localhost:5173"
    )
    assert s.cors_origins == ["https://a.github.io", "http://localhost:5173"]


def test_password_with_special_characters_is_quoted() -> None:
    s = ApiSettings(db_user="u", db_password="p w'd\\x", api_token="x" * 40)
    assert "password='p w\\'d\\\\x'" in s.conninfo


def test_failed_auth_limiter_blocks_and_expires(monkeypatch: pytest.MonkeyPatch) -> None:
    now = [1000.0]
    monkeypatch.setattr("tracker_api.security.time.monotonic", lambda: now[0])
    lim = FailedAuthLimiter(max_failures=3, window_s=60)
    for _ in range(3):
        assert lim.retry_after("1.2.3.4") is None
        lim.record_failure("1.2.3.4")
    assert lim.retry_after("1.2.3.4") == 61
    assert lim.retry_after("5.6.7.8") is None  # other clients unaffected
    now[0] += 61
    assert lim.retry_after("1.2.3.4") is None


def test_failed_auth_limiter_memory_is_bounded() -> None:
    lim = FailedAuthLimiter(max_failures=3, window_s=60, max_tracked=100)
    for i in range(1000):
        lim.record_failure(f"10.0.{i // 256}.{i % 256}")
    assert len(lim._failures) <= 100

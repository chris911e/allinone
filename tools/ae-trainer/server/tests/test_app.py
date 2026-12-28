import re
import sqlite3
from collections import Counter
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any, get_args
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

import httpx2
import pytest
from fastapi.testclient import TestClient

from ae_trainer import content
from ae_trainer.app import create_app
from ae_trainer.config import Settings
from ae_trainer.progress import MAX_BOX, CardProgress, advance, replay, streak

DAY = date(2027, 1, 10)


class Clock:
    def __init__(self) -> None:
        self.now = datetime(2027, 1, 10, 12, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.now


CLIENT_ID = UUID(int=7)
ALICE, BOB = str(UUID(int=1)), str(UUID(int=2))

type Make = Callable[..., TestClient]


class FakePps:
    """Stands in for pps-access-manager: any code logs in `user_id`."""

    def __init__(self) -> None:
        self.user_id = ALICE
        self.token_status = 200
        self.token_form: dict[str, list[str]] = {}

    async def handle(self, _: object, request: httpx2.Request) -> httpx2.Response:
        if request.url.path == "/auth/token":
            self.token_form = parse_qs((await request.aread()).decode())
            if self.token_status != 200:
                return httpx2.Response(self.token_status, json={"error": "invalid_grant"}, request=request)
            token = {"access_token": "t", "token_type": "bearer", "expires_in": 900}
            return httpx2.Response(200, json=token, request=request)
        assert request.headers["authorization"] == "Bearer t"
        user = {"id": self.user_id, "email": "alice@example.com", "role": "user"}
        return httpx2.Response(200, json=user, request=request)


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
def pps(monkeypatch: pytest.MonkeyPatch) -> FakePps:
    fake = FakePps()
    monkeypatch.setattr(
        httpx2.AsyncHTTPTransport, "handle_async_request", lambda transport, request: fake.handle(transport, request)
    )
    return fake


def start_login(client: TestClient) -> dict[str, list[str]]:
    response = client.get("/login", follow_redirects=False)
    target = urlsplit(response.headers["location"])
    assert f"{target.scheme}://{target.netloc}{target.path}" == "http://pps.test/auth/authorize"
    return parse_qs(target.query)


def finish_login(client: TestClient, state: str) -> httpx2.Response:
    return client.get("/callback", params={"code": "c", "state": state}, follow_redirects=False)


@pytest.fixture
def make(tmp_path: Path, clock: Clock, pps: FakePps) -> Make:
    def build(user: str | None = ALICE, public_url: str = "http://localhost:3001") -> TestClient:
        settings = Settings(
            pps_url="http://pps.test/",
            pps_client_id=CLIENT_ID,
            session_secret="x" * 32,
            public_url=public_url,
            ae_db=tmp_path / "sub" / "ae.db",
        )
        client = TestClient(create_app(settings, clock), base_url=public_url)
        if user:
            pps.user_id = user
            assert finish_login(client, start_login(client)["state"][0]).headers["location"] == f"{public_url}/"
        return client

    return build


def test_vocabulary_is_complete_and_consistent() -> None:
    data = content.load()
    count = Counter(c.week for c in data.cards)
    assert [count[w.id] for w in data.weeks] == [15, 17, 11, 6, 17, 10, 12, 13, 11, 12]
    assert sorted(c.figure for c in data.cards if c.figure) == sorted(get_args(content.Figure))
    for c in data.cards:
        assert c.de.strip()
        assert "ß" not in c.de + "".join(c.related)
        assert bool(c.examples) != bool(c.figure)  # every word of the PDF has an example, the visuals have none
        for example in c.examples:
            assert re.search(r"\{[^{}]+\}", example)
            assert not re.search(r"[{}]", re.sub(r"\{[^{}]+\}", "", example))
        for text in (c.en, *c.related):
            assert text.count("_") % 2 == 0


def test_boxes() -> None:
    card = advance(CardProgress(), True, DAY)
    assert (card.box, card.due) == (2, DAY + timedelta(days=1))
    again = advance(card, True, DAY)
    assert (again.box, again.due, again.seen) == (2, card.due, 2)  # not twice on the same day
    later = advance(card, True, DAY + timedelta(days=1))
    assert (later.box, later.due) == (3, DAY + timedelta(days=4))
    wrong = advance(later, False, DAY)
    assert (wrong.box, wrong.due) == (1, DAY)
    assert advance(CardProgress(box=MAX_BOX, due=DAY), True, DAY).box == MAX_BOX


def test_example_is_tracked_apart_from_the_word() -> None:
    card = replay([(1, "type", True, DAY), (1, "use", False, DAY)])[1]
    assert (card.known, card.used, card.box, card.seen) == (True, False, 2, 1)


def test_streak() -> None:
    days = {DAY - timedelta(days=n) for n in (1, 2, 4)}
    assert streak(days, DAY) == 2
    assert streak(days | {DAY}, DAY) == 3
    assert streak(set(), DAY) == 0


def answer(client: TestClient, card: int, correct: bool = True, kind: str = "card", **more: object) -> dict[str, Any]:
    response = client.post("/api/reviews", json={"card": card, "kind": kind, "correct": correct, **more})
    assert response.status_code == 200
    return dict(response.json())


def test_reviews_persist_and_become_due(make: Make, clock: Clock) -> None:
    assert answer(make(), 101)["cards"]["101"]["is_due"] is False
    clock.now += timedelta(days=1)
    body = make().get("/api/progress").json()  # new app, same file
    assert body["cards"]["101"]["is_due"] is True
    assert (body["today"], body["streak"]) == (0, 1)


def test_undo_and_correction(make: Make) -> None:
    client = make()
    answer(client, 101)
    last = answer(client, 101, False)["last_review"]
    assert client.patch(f"/api/reviews/{last}", json={"correct": True}).json()["cards"]["101"]["known"] is True
    client.patch(f"/api/reviews/{last}", json={"correct": False})
    card = client.delete(f"/api/reviews/{last}").json()["cards"]["101"]
    assert (card["box"], card["known"]) == (2, True)
    assert client.delete(f"/api/reviews/{last}").status_code == 404
    assert client.patch(f"/api/reviews/{last}", json={"correct": True}).status_code == 404


def test_star_and_note_are_independent(make: Make) -> None:
    client = make()
    client.patch("/api/cards/101", json={"star": True})
    card = client.patch("/api/cards/101", json={"note": "certain"}).json()["cards"]["101"]
    assert (card["star"], card["note"], card["box"]) == (True, "certain", 0)
    card = client.patch("/api/cards/101", json={"star": False, "note": ""}).json()["cards"]["101"]
    assert (card["star"], card["note"]) == (False, "")


def test_quiz_saves_every_answer(make: Make) -> None:
    client = make()
    quiz = client.post("/api/quizzes", json={"weeks": ["sw1", "sw3"], "total": 3}).json()["quizzes"][0]
    assert (quiz["weeks"], quiz["answered"], quiz["correct"]) == (["sw1", "sw3"], 0, 0)
    answer(client, 101, kind="choice", quiz=quiz["id"])
    body = answer(client, 102, False, kind="use", quiz=quiz["id"])
    assert (body["quizzes"][0]["answered"], body["quizzes"][0]["correct"], body["quizzes"][0]["total"]) == (2, 1, 3)
    assert (body["cards"]["102"]["known"], body["cards"]["102"]["used"]) == (None, False)
    assert body["run"] == {}
    assert client.delete(f"/api/reviews/{body['last_review']}").status_code == 404  # keeps the result intact


def test_run_through_a_week_is_remembered_and_repeated(make: Make) -> None:
    client = make()
    answer(client, 101, run=True)
    answer(client, 301, run=True)
    assert answer(client, 102, False, run=True)["run"] == {"101": True, "102": False, "301": True}
    answer(client, 103)  # other practice doesn't count
    client = make()
    body = client.get("/api/progress").json()
    assert (body["run"], body["repeats"]) == ({"101": True, "102": False, "301": True}, {})
    body = client.post("/api/runs/restart", json={"week": "sw1", "all": False}).json()
    assert (body["run"], body["repeats"]) == ({"101": True, "301": True}, {"sw1": 1})
    body = client.post("/api/runs/restart", json={"week": "sw1", "all": True}).json()
    assert (body["run"], body["repeats"]) == ({"301": True}, {"sw1": 2})  # other weeks stay
    assert body["cards"]["101"]["seen"] == 1  # the learning progress stays


def test_undo_puts_the_card_back_into_the_run(make: Make) -> None:
    client = make()
    last = answer(client, 101, run=True)["last_review"]
    assert client.delete(f"/api/reviews/{last}").json()["run"] == {}


def test_opening_the_page_goes_straight_to_the_login(make: Make) -> None:
    client = make(user=None)
    response = client.get("/", follow_redirects=False)
    assert (response.status_code, response.headers["location"]) == (303, "http://localhost:3001/login")
    assert client.get("/?login=failed", follow_redirects=False).status_code == 200  # no endless loop
    assert make().get("/", follow_redirects=False).status_code == 200


@pytest.mark.parametrize(
    ("path", "body", "status"),
    [
        ("/api/reviews", {"card": 1, "kind": "card", "correct": True}, 404),
        ("/api/reviews", {"card": 101, "kind": "guess", "correct": True}, 422),
        ("/api/reviews", {"card": 101, "kind": "card", "correct": True, "quiz": 99}, 404),
        ("/api/reviews", {"card": 551, "kind": "use", "correct": True}, 422),
        ("/api/quizzes", {"weeks": [], "total": 1}, 422),
        ("/api/quizzes", {"weeks": ["sw4"], "total": 1}, 404),
        ("/api/runs/restart", {"week": "sw4", "all": True}, 404),
    ],
)
def test_rejects_bad_input_without_saving(make: Make, path: str, body: object, status: int) -> None:
    client = make()
    assert client.post(path, json=body).status_code == status
    progress = client.get("/api/progress").json()
    assert (progress["today"], progress["quizzes"], progress["repeats"]) == (0, [], {})


def test_only_local_hosts_and_no_database_download(make: Make, tmp_path: Path) -> None:
    client = make()
    assert client.get("/api/progress", headers={"host": "evil.example"}).status_code == 400
    assert client.get("/server/data/ae.db").status_code == 404
    with sqlite3.connect(tmp_path / "sub" / "ae.db") as conn:
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"


def test_login_uses_pkce_and_the_registered_address(make: Make, pps: FakePps) -> None:
    client = make(user=None)
    query = start_login(client)
    assert query["client_id"] == [str(CLIENT_ID)]
    assert query["redirect_uri"] == ["http://localhost:3001/callback"]
    assert query["code_challenge_method"] == ["S256"]
    cookie = finish_login(client, query["state"][0]).headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=lax" in cookie and "secure" not in cookie
    assert pps.token_form["code_verifier"][0] not in str(query)
    assert "client_secret" not in pps.token_form
    assert client.get("/api/progress").json()["email"] == "alice@example.com"


def test_cookie_is_secure_on_https(make: Make) -> None:
    client = make(user=None, public_url="https://ads.example.com")
    assert "secure" in client.get("/login", follow_redirects=False).headers["set-cookie"].lower()


def test_nothing_works_without_login(make: Make) -> None:
    client = make(user=None)
    client.cookies.set("ae_trainer_session", "eyJ1c2VyIjp7fX0=.forged.signature")
    for method, path in [
        ("GET", "/api/content"),
        ("GET", "/api/progress"),
        ("GET", "/api/stats"),
        ("POST", "/api/reviews"),
        ("DELETE", "/api/reviews/1"),
        ("PATCH", "/api/reviews/1"),
        ("PATCH", "/api/cards/101"),
        ("POST", "/api/quizzes"),
        ("POST", "/api/runs/restart"),
    ]:
        assert client.request(method, path).status_code == 401, path


def test_failed_logins_do_not_sign_in(make: Make, pps: FakePps) -> None:
    client = make(user=None)
    start_login(client)
    assert finish_login(client, "wrong-state").headers["location"].endswith("/?login=failed")
    denied = client.get("/callback", params={"error": "access_denied"}, follow_redirects=False)
    assert denied.headers["location"].endswith("/?login=failed")
    pps.token_status = 400
    state = start_login(client)["state"][0]
    assert finish_login(client, state).headers["location"].endswith("/?login=failed")
    assert client.get("/api/progress").status_code == 401


def test_logout(make: Make) -> None:
    client = make()
    assert client.post("/logout").status_code == 204
    assert client.get("/api/progress").status_code == 401


def test_users_are_separate(make: Make) -> None:
    alice, bob = make(ALICE), make(BOB)
    quiz = alice.post("/api/quizzes", json={"weeks": ["sw1"], "total": 1}).json()["quizzes"][0]["id"]
    review = answer(alice, 101, run=True)["last_review"]
    alice.patch("/api/cards/101", json={"star": True, "note": "privat"})
    alice.post("/api/runs/restart", json={"week": "sw3", "all": True})
    seen = bob.get("/api/progress").json()
    assert [seen[k] for k in ("cards", "today", "quizzes", "run", "repeats")] == [{}, 0, [], {}, {}]
    assert bob.delete(f"/api/reviews/{review}").status_code == 404
    assert bob.patch(f"/api/reviews/{review}", json={"correct": False}).status_code == 404
    stolen = {"card": 101, "kind": "type", "correct": True, "quiz": quiz}
    assert bob.post("/api/reviews", json=stolen).status_code == 404
    bob.patch("/api/cards/101", json={"note": "Bob"})
    bob.post("/api/runs/restart", json={"week": "sw1", "all": True})
    body = alice.get("/api/progress").json()
    assert body["run"] == {"101": True}
    card = body["cards"]["101"]
    assert (card["note"], card["star"], card["known"]) == ("privat", True, True)


def test_stats_show_every_day(make: Make, clock: Clock) -> None:
    client = make()
    assert client.get("/api/stats").json() == []
    cards = client.get("/api/content").json()["cards"]
    a, b = [c["id"] for c in cards if c.get("examples")][:2]
    client.post("/api/reviews", json={"card": a, "kind": "card", "correct": True})
    client.post("/api/reviews", json={"card": b, "kind": "type", "correct": False})
    clock.now += timedelta(days=2)
    client.post("/api/reviews", json={"card": b, "kind": "choice", "correct": True})
    client.post("/api/reviews", json={"card": a, "kind": "use", "correct": False})  # an answer, but a stays known
    days = client.get("/api/stats").json()
    assert [d["day"] for d in days] == ["2027-01-09", "2027-01-10", "2027-01-11", "2027-01-12"]
    assert [(d["known"], d["unknown"], d["answers"], d["right"]) for d in days] == [
        (0, 0, 0, 0),
        (1, 1, 2, 1),
        (1, 1, 0, 0),
        (2, 0, 2, 1),
    ]
    assert make(BOB).get("/api/stats").json() == []

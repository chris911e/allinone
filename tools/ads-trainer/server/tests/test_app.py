import sqlite3
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

import httpx2
import pytest
from fastapi.testclient import TestClient

from ads_trainer import content
from ads_trainer.app import create_app
from ads_trainer.config import Settings
from ads_trainer.progress import GOOD, MAX_BOX, PARTLY, WRONG, CardProgress, advance, streak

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
    def build(user: str | None = ALICE, public_url: str = "http://localhost:3000") -> TestClient:
        settings = Settings(
            pps_url="http://pps.test/",
            pps_client_id=CLIENT_ID,
            session_secret="x" * 32,
            public_url=public_url,
            ads_db=tmp_path / "sub" / "ads.db",
        )
        client = TestClient(create_app(settings, clock), base_url=public_url)
        if user:
            pps.user_id = user
            assert finish_login(client, start_login(client)["state"][0]).headers["location"] == f"{public_url}/"
        return client

    return build


def test_catalogue_is_complete_and_consistent() -> None:
    data = content.load()
    ids = [q.id for q in data.questions]
    assert len(ids) == len(set(ids)) == 165
    assert {q.topic for q in data.questions} == set(data.topics)
    for q in data.questions:
        assert q.answer.strip()
        assert "ß" not in q.answer + q.question
        for name in (q.figure, q.example_figure):
            assert name is None or name in data.figures
        if "folgender Code" in q.question or "folgender Algorithmus" in q.question:
            assert q.code
    for figure in data.figures.values():
        assert all(edge[0] in figure.nodes and edge[1] in figure.nodes for edge in figure.edges)


def test_boxes() -> None:
    card = advance(CardProgress(), GOOD, DAY)
    assert (card.box, card.due) == (2, DAY + timedelta(days=1))
    again = advance(card, GOOD, DAY)
    assert (again.box, again.due, again.seen) == (2, card.due, 2)  # not twice on the same day
    later = advance(card, GOOD, DAY + timedelta(days=1))
    assert (later.box, later.due) == (3, DAY + timedelta(days=4))
    assert advance(later, PARTLY, DAY).box == 3
    wrong = advance(later, WRONG, DAY)
    assert (wrong.box, wrong.due) == (1, DAY)
    assert advance(CardProgress(box=MAX_BOX, due=DAY), GOOD, DAY).box == MAX_BOX


def test_streak() -> None:
    days = {DAY - timedelta(days=n) for n in (1, 2, 4)}
    assert streak(days, DAY) == 2
    assert streak(days | {DAY}, DAY) == 3
    assert streak(set(), DAY) == 0


def test_reviews_persist_and_become_due(make: Make, clock: Clock) -> None:
    body = make().post("/api/reviews", json={"card": 112, "rating": 2}).json()
    assert body["cards"]["112"]["is_due"] is False
    clock.now += timedelta(days=1)
    body = make().get("/api/progress").json()  # new app, same file
    assert body["cards"]["112"]["is_due"] is True
    assert (body["today"], body["streak"]) == (0, 1)


def test_undo(make: Make) -> None:
    client = make()
    client.post("/api/reviews", json={"card": 112, "rating": 2})
    last = client.post("/api/reviews", json={"card": 112, "rating": 0}).json()["last_review"]
    body = client.delete(f"/api/reviews/{last}").json()
    assert (body["cards"]["112"]["box"], body["cards"]["112"]["last"]) == (2, 2)
    assert client.delete(f"/api/reviews/{last}").status_code == 404


def test_star_and_note_are_independent(make: Make) -> None:
    client = make()
    client.patch("/api/cards/112", json={"star": True})
    card = client.patch("/api/cards/112", json={"note": "Telefonbuch"}).json()["cards"]["112"]
    assert (card["star"], card["note"], card["box"]) == (True, "Telefonbuch", 0)
    card = client.patch("/api/cards/112", json={"star": False, "note": ""}).json()["cards"]["112"]
    assert (card["star"], card["note"]) == (False, "")


def test_exam_counts_as_reviews(make: Make) -> None:
    client = make()
    results = [{"card": 112, "rating": 2}, {"card": 113, "rating": 1}]
    body = client.post("/api/exams", json={"seconds": 600, "results": results}).json()
    assert (body["exams"][0]["count"], body["exams"][0]["points"]) == (2, 3)
    assert body["today"] == 2
    # A practice undo must not tear a finished exam apart.
    assert client.delete(f"/api/reviews/{body['last_review']}").status_code == 404


def cruise(client: TestClient, card: int, rating: int) -> dict[str, bool]:
    body = client.post("/api/reviews", json={"card": card, "rating": rating, "cruise": True}).json()
    return dict(body["cruise"])


def test_cruise_is_remembered_and_can_be_restarted(make: Make) -> None:
    client = make()
    cruise(client, 112, 2)
    assert cruise(client, 113, 0) == {"112": True, "113": False}
    client.post("/api/reviews", json={"card": 114, "rating": 2})  # other practice doesn't count
    client = make()
    assert client.get("/api/progress").json()["cruise"] == {"112": True, "113": False}
    assert client.post("/api/cruise/restart", json={"all": False}).json()["cruise"] == {"112": True}
    assert cruise(client, 113, 2) == {"112": True, "113": True}
    body = client.post("/api/cruise/restart", json={"all": True}).json()
    assert (body["cruise"], body["cards"]["113"]["seen"]) == ({}, 2)  # the learning progress stays


def test_undo_puts_the_card_back_into_the_run(make: Make) -> None:
    client = make()
    cruise(client, 112, 2)
    last = client.get("/api/progress").json()["last_review"]
    assert client.delete(f"/api/reviews/{last}").json()["cruise"] == {}


def test_opening_the_page_goes_straight_to_the_login(make: Make) -> None:
    client = make(user=None)
    response = client.get("/", follow_redirects=False)
    assert (response.status_code, response.headers["location"]) == (303, "http://localhost:3000/login")
    assert client.get("/?login=failed", follow_redirects=False).status_code == 200  # no endless loop
    assert make().get("/", follow_redirects=False).status_code == 200


@pytest.mark.parametrize(
    ("path", "body", "status"),
    [
        ("/api/reviews", {"card": 1, "rating": 2}, 404),
        ("/api/reviews", {"card": 112, "rating": 3}, 422),
        ("/api/exams", {"seconds": 1, "results": []}, 422),
        ("/api/exams", {"seconds": 1, "results": [{"card": 112, "rating": 2}, {"card": 1, "rating": 2}]}, 404),
    ],
)
def test_rejects_bad_input_without_saving(make: Make, path: str, body: object, status: int) -> None:
    client = make()
    assert client.post(path, json=body).status_code == status
    progress = client.get("/api/progress").json()
    assert (progress["today"], progress["exams"]) == (0, [])


def test_only_local_hosts_and_no_database_download(make: Make, tmp_path: Path) -> None:
    client = make()
    assert client.get("/api/progress", headers={"host": "evil.example"}).status_code == 400
    assert client.get("/server/data/ads.db").status_code == 404
    with sqlite3.connect(tmp_path / "sub" / "ads.db") as conn:
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"


def test_login_uses_pkce_and_the_registered_address(make: Make, pps: FakePps) -> None:
    client = make(user=None)
    query = start_login(client)
    assert query["client_id"] == [str(CLIENT_ID)]
    assert query["redirect_uri"] == ["http://localhost:3000/callback"]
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
    client.cookies.set("ads_trainer_session", "eyJ1c2VyIjp7fX0=.forged.signature")
    for method, path in [
        ("GET", "/api/content"),
        ("GET", "/api/progress"),
        ("GET", "/api/stats"),
        ("POST", "/api/reviews"),
        ("DELETE", "/api/reviews/1"),
        ("PATCH", "/api/cards/112"),
        ("POST", "/api/exams"),
        ("POST", "/api/cruise/restart"),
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
    review = alice.post("/api/reviews", json={"card": 112, "rating": 2}).json()["last_review"]
    alice.patch("/api/cards/112", json={"star": True, "note": "privat"})
    alice.post("/api/exams", json={"seconds": 1, "results": [{"card": 113, "rating": 2}]})
    cruise(alice, 114, 2)
    seen = bob.get("/api/progress").json()
    assert (seen["cards"], seen["today"], seen["exams"], seen["cruise"]) == ({}, 0, [], {})
    assert bob.delete(f"/api/reviews/{review}").status_code == 404
    bob.patch("/api/cards/112", json={"note": "Bob"})
    bob.post("/api/cruise/restart", json={"all": True})
    assert alice.get("/api/progress").json()["cruise"] == {"114": True}
    card = alice.get("/api/progress").json()["cards"]["112"]
    assert (card["note"], card["star"], card["seen"]) == ("privat", True, 1)


def test_stats_show_every_day(make: Make, clock: Clock) -> None:
    client = make()
    assert client.get("/api/stats").json() == []
    for card, rating in ((112, 2), (113, 1), (114, 0)):
        client.post("/api/reviews", json={"card": card, "rating": rating})
    clock.now += timedelta(days=2)
    client.post("/api/reviews", json={"card": 112, "rating": 0})
    client.post("/api/reviews", json={"card": 113, "rating": 2})
    client.post("/api/reviews", json={"card": 114, "rating": 2})
    days = client.get("/api/stats").json()
    assert [d["day"] for d in days] == ["2027-01-09", "2027-01-10", "2027-01-11", "2027-01-12"]
    assert [(d["known"], d["unknown"], d["answers"], d["right"]) for d in days] == [
        (0, 0, 0, 0),
        (1, 2, 3, 1),
        (1, 2, 0, 0),
        (2, 1, 3, 2),
    ]
    assert make(BOB).get("/api/stats").json() == []

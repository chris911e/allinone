"""HTTP API plus the static frontend, all on one port. Everything under /api needs a login."""

import sqlite3
import sys
from collections.abc import Awaitable, Callable
from datetime import UTC, date, datetime
from typing import Annotated, Literal

import uvicorn
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, ValidationError
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import content as catalogue
from . import db
from .auth import CurrentUser, User, add_login, current_user, signed_in
from .config import TOOL, Settings
from .progress import GOOD, CardProgress, Day, history, replay, streak

Rating = Literal[0, 1, 2]


class ReviewIn(BaseModel):
    card: int
    rating: Rating


class AnswerIn(ReviewIn):
    cruise: bool = False  # part of the run through all questions


class RestartIn(BaseModel):
    all: bool  # False: only the cards not known yet


class ExamIn(BaseModel):
    seconds: Annotated[int, Field(ge=0, le=86_400)]
    results: Annotated[list[ReviewIn], Field(min_length=1, max_length=50)]


class CardIn(BaseModel):
    star: bool | None = None
    note: Annotated[str, Field(max_length=5000)] | None = None


class CardOut(CardProgress):
    is_due: bool = False
    star: bool = False
    note: str = ""


class ExamOut(BaseModel):
    id: int
    at: datetime
    seconds: int
    count: int
    points: int  # out of 2 * count


class Progress(BaseModel):
    email: str
    cards: dict[int, CardOut]
    today: int
    streak: int
    last_review: int | None
    exams: list[ExamOut]
    cruise: dict[int, bool]  # run through all questions: answered cards, and whether they were known


def local_day(at: str) -> date:
    return datetime.fromisoformat(at).astimezone().date()


def read_progress(conn: sqlite3.Connection, user: User, known: set[int], today: date) -> Progress:
    me = (str(user.id),)
    rows = conn.execute("SELECT id, card, rating, at FROM reviews WHERE user = ? ORDER BY id", me).fetchall()
    reviews = [(r["card"], r["rating"], local_day(r["at"])) for r in rows]
    cards = {
        card: CardOut(**p.model_dump(), is_due=p.due is not None and p.due <= today)
        for card, p in replay(reviews).items()
        if card in known
    }
    for row in conn.execute("SELECT id, star, note FROM cards WHERE user = ?", me):
        if row["id"] in known:
            card = cards.setdefault(row["id"], CardOut())
            card.star, card.note = bool(row["star"]), row["note"]
    exams = conn.execute(
        "SELECT e.id, e.at, e.seconds, count(*) AS count, sum(r.rating) AS points"
        " FROM exams e JOIN reviews r ON r.exam = e.id WHERE e.user = ? GROUP BY e.id ORDER BY e.id DESC",
        me,
    )
    return Progress(
        email=user.email,
        cards=cards,
        today=sum(day == today for _, _, day in reviews),
        streak=streak({day for _, _, day in reviews}, today),
        last_review=rows[-1]["id"] if rows else None,
        exams=[ExamOut(**dict(e)) for e in exams],
        cruise={
            r["card"]: r["rating"] == GOOD
            for r in conn.execute(
                "SELECT c.card, r.rating FROM cruise c JOIN reviews r ON r.id = c.review WHERE c.user = ?", me
            )
            if r["card"] in known
        },
    )


def create_app(settings: Settings, now: Callable[[], datetime] = lambda: datetime.now(UTC)) -> FastAPI:
    path = settings.ads_db
    db.init(path)
    content = catalogue.load()
    known = {q.id for q in content.questions}
    app = FastAPI(title="ADS-Trainer", docs_url=None, redoc_url=None, openapi_url=None)
    add_login(app, settings)
    # Only answer to our own host name, so no other website can reach the API via DNS rebinding.
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=[settings.host])
    api = APIRouter(prefix="/api", dependencies=[Depends(current_user)])

    @app.middleware("http")
    async def always_revalidate(request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-cache"
        return response

    def progress(conn: sqlite3.Connection, user: User) -> Progress:
        return read_progress(conn, user, known, now().astimezone().date())

    def require(card: int) -> None:
        if card not in known:
            raise HTTPException(404, "Unbekannte Karte")

    @api.get("/content", response_model_exclude_none=True)
    def get_content() -> catalogue.Content:
        return content

    @api.get("/progress")
    def get_progress(user: CurrentUser) -> Progress:
        with db.transaction(path) as conn:
            return progress(conn, user)

    @api.get("/stats")
    def get_stats(user: CurrentUser) -> list[Day]:
        with db.transaction(path) as conn:
            rows = conn.execute("SELECT card, rating, at FROM reviews WHERE user = ? ORDER BY id", (str(user.id),))
            reviews = [(r["card"], r["rating"], local_day(r["at"])) for r in rows]
        return history(reviews, known, now().astimezone().date())

    @api.post("/reviews")
    def add_review(body: AnswerIn, user: CurrentUser) -> Progress:
        require(body.card)
        with db.transaction(path) as conn:
            review = conn.execute(
                "INSERT INTO reviews (user, card, rating, at) VALUES (?, ?, ?, ?)",
                (str(user.id), body.card, body.rating, now().isoformat()),
            ).lastrowid
            if body.cruise:
                conn.execute("INSERT OR REPLACE INTO cruise VALUES (?, ?, ?)", (str(user.id), body.card, review))
            return progress(conn, user)

    @api.delete("/reviews/{review}")
    def undo_review(review: int, user: CurrentUser) -> Progress:
        with db.transaction(path) as conn:
            if (
                conn.execute(
                    "DELETE FROM reviews WHERE id = ? AND user = ? AND exam IS NULL", (review, str(user.id))
                ).rowcount
                == 0
            ):
                raise HTTPException(404, "Unbekannte Bewertung")
            return progress(conn, user)

    @api.patch("/cards/{card}")
    def edit_card(card: int, body: CardIn, user: CurrentUser) -> Progress:
        require(card)
        with db.transaction(path) as conn:
            conn.execute("INSERT OR IGNORE INTO cards (user, id) VALUES (?, ?)", (str(user.id), card))
            conn.execute(
                "UPDATE cards SET star = coalesce(?, star), note = coalesce(?, note) WHERE user = ? AND id = ?",
                (body.star, body.note, str(user.id), card),
            )
            return progress(conn, user)

    @api.post("/exams")
    def add_exam(body: ExamIn, user: CurrentUser) -> Progress:
        for result in body.results:
            require(result.card)
        at = now().isoformat()
        with db.transaction(path) as conn:
            exam = conn.execute(
                "INSERT INTO exams (user, at, seconds) VALUES (?, ?, ?)", (str(user.id), at, body.seconds)
            ).lastrowid
            conn.executemany(
                "INSERT INTO reviews (user, card, rating, at, exam) VALUES (?, ?, ?, ?, ?)",
                [(str(user.id), r.card, r.rating, at, exam) for r in body.results],
            )
            return progress(conn, user)

    @api.post("/cruise/restart")
    def restart_cruise(body: RestartIn, user: CurrentUser) -> Progress:
        """Put cards back into the run. What was learned stays: only the run is reset, not the reviews."""
        with db.transaction(path) as conn:
            conn.execute(
                "DELETE FROM cruise WHERE user = ? AND (? OR review IN (SELECT id FROM reviews WHERE rating < ?))",
                (str(user.id), body.all, GOOD),
            )
            return progress(conn, user)

    app.include_router(api)

    @app.get("/")
    def index(request: Request, login: str | None = None) -> Response:
        # Straight to the login page, except after a failed login: that would go in circles.
        if login != "failed" and not signed_in(request):
            return RedirectResponse(f"{settings.public_url}/login", 303)
        return FileResponse(TOOL / "index.html")

    for folder in ("dist", "styles", "fonts", "icons"):
        app.mount(f"/{folder}", StaticFiles(directory=TOOL / folder, check_dir=False))
    return app


def run() -> None:
    try:
        settings = Settings()
    except ValidationError as exc:
        problems = "\n".join(f"  {str(e['loc'][0]).upper()}: {e['msg']}" for e in exc.errors())
        sys.exit(f"Einstellungen fehlen oder sind ungültig (server/.env, siehe README):\n{problems}")
    app = create_app(settings)
    print(f"ADS-Trainer läuft auf {settings.public_url}/  (beenden mit Ctrl+C)", flush=True)
    uvicorn.run(app, host=settings.bind, port=settings.port, log_level="warning")

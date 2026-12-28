"""HTTP API plus the static frontend, all on one port. Everything under /api needs a login."""

import sqlite3
import sys
from collections.abc import Awaitable, Callable, Container
from datetime import UTC, date, datetime
from typing import Annotated, Literal

import uvicorn
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, ValidationError
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import content as vocabulary
from . import db
from .auth import CurrentUser, User, add_login, current_user, signed_in
from .config import TOOL, Settings
from .progress import CardProgress, Day, history, replay, streak

Kind = Literal["card", "type", "choice", "use"]


class ReviewIn(BaseModel):
    card: int
    kind: Kind
    correct: bool
    run: bool = False  # part of the run through a week
    quiz: int | None = None


class CorrectionIn(BaseModel):
    correct: bool


class RestartIn(BaseModel):
    week: str
    all: bool  # False: only the cards not known yet


class QuizIn(BaseModel):
    weeks: Annotated[list[str], Field(min_length=1)]
    total: Annotated[int, Field(ge=1, le=1000)]


class CardIn(BaseModel):
    star: bool | None = None
    note: Annotated[str, Field(max_length=5000)] | None = None


class CardOut(CardProgress):
    is_due: bool = False
    star: bool = False
    note: str = ""


class QuizOut(BaseModel):
    id: int
    at: datetime
    weeks: list[str]
    total: int
    answered: int
    correct: int


class Progress(BaseModel):
    email: str
    cards: dict[int, CardOut]
    today: int
    streak: int
    last_review: int | None
    quizzes: list[QuizOut]  # newest first
    run: dict[int, bool]  # current run through each week: answered cards, and whether they were known
    repeats: dict[str, int]


def local_day(at: str) -> date:
    return datetime.fromisoformat(at).astimezone().date()


def read_progress(conn: sqlite3.Connection, user: User, known: Container[int], today: date) -> Progress:
    me = (str(user.id),)
    rows = conn.execute("SELECT id, card, kind, correct, at FROM reviews WHERE user = ? ORDER BY id", me).fetchall()
    reviews = [(r["card"], r["kind"], bool(r["correct"]), local_day(r["at"])) for r in rows]
    cards = {
        card: CardOut(**p.model_dump(), is_due=p.due is not None and p.due <= today)
        for card, p in replay(reviews).items()
        if card in known
    }
    for row in conn.execute("SELECT id, star, note FROM cards WHERE user = ?", me):
        if row["id"] in known:
            card = cards.setdefault(row["id"], CardOut())
            card.star, card.note = bool(row["star"]), row["note"]
    quizzes = conn.execute(
        "SELECT q.id, q.at, q.weeks, q.total, count(r.id) AS answered, coalesce(sum(r.correct), 0) AS correct"
        " FROM quizzes q LEFT JOIN reviews r ON r.quiz = q.id WHERE q.user = ? GROUP BY q.id ORDER BY q.id DESC",
        me,
    )
    days = {day for *_, day in reviews}
    return Progress(
        email=user.email,
        cards=cards,
        today=sum(day == today for *_, day in reviews),
        streak=streak(days, today),
        last_review=rows[-1]["id"] if rows else None,
        quizzes=[QuizOut(**{**dict(q), "weeks": q["weeks"].split(",")}) for q in quizzes],
        run={
            r["card"]: bool(r["correct"])
            for r in conn.execute(
                "SELECT u.card, r.correct FROM runs u JOIN reviews r ON r.id = u.review WHERE u.user = ?", me
            )
            if r["card"] in known
        },
        repeats={r["week"]: r["count"] for r in conn.execute("SELECT week, count FROM repeats WHERE user = ?", me)},
    )


def create_app(settings: Settings, now: Callable[[], datetime] = lambda: datetime.now(UTC)) -> FastAPI:
    path = settings.ae_db
    db.init(path)
    content = vocabulary.load()
    known = {c.id: c for c in content.cards}
    weeks = {w.id: [c.id for c in content.cards if c.week == w.id] for w in content.weeks}
    app = FastAPI(title="AE-Trainer", docs_url=None, redoc_url=None, openapi_url=None)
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
    def get_content() -> vocabulary.Content:
        return content

    @api.get("/progress")
    def get_progress(user: CurrentUser) -> Progress:
        with db.transaction(path) as conn:
            return progress(conn, user)

    @api.get("/stats")
    def get_stats(user: CurrentUser) -> list[Day]:
        with db.transaction(path) as conn:
            rows = conn.execute(
                "SELECT card, kind, correct, at FROM reviews WHERE user = ? ORDER BY id", (str(user.id),)
            )
            reviews = [(r["card"], r["kind"], bool(r["correct"]), local_day(r["at"])) for r in rows]
        return history(reviews, known, now().astimezone().date())

    @api.post("/reviews")
    def add_review(body: ReviewIn, user: CurrentUser) -> Progress:
        require(body.card)
        if body.kind == "use" and (body.run or not known[body.card].examples):
            raise HTTPException(422, "Keine Anwendung")
        with db.transaction(path) as conn:
            if (
                body.quiz is not None
                and not conn.execute(
                    "SELECT 1 FROM quizzes WHERE id = ? AND user = ?", (body.quiz, str(user.id))
                ).fetchone()
            ):
                raise HTTPException(404, "Unbekanntes Quiz")
            review = conn.execute(
                "INSERT INTO reviews (user, card, kind, correct, at, quiz) VALUES (?, ?, ?, ?, ?, ?)",
                (str(user.id), body.card, body.kind, body.correct, now().isoformat(), body.quiz),
            ).lastrowid
            if body.run:
                conn.execute("INSERT OR REPLACE INTO runs VALUES (?, ?, ?)", (str(user.id), body.card, review))
            return progress(conn, user)

    @api.patch("/reviews/{review}")
    def correct_review(review: int, body: CorrectionIn, user: CurrentUser) -> Progress:
        """For typed answers that were right after all, such as a synonym."""
        with db.transaction(path) as conn:
            changed = conn.execute(
                "UPDATE reviews SET correct = ? WHERE id = ? AND user = ?", (body.correct, review, str(user.id))
            ).rowcount
            if not changed:
                raise HTTPException(404, "Unbekannte Antwort")
            return progress(conn, user)

    @api.delete("/reviews/{review}")
    def undo_review(review: int, user: CurrentUser) -> Progress:
        with db.transaction(path) as conn:
            deleted = conn.execute(
                "DELETE FROM reviews WHERE id = ? AND user = ? AND quiz IS NULL", (review, str(user.id))
            ).rowcount
            if not deleted:
                raise HTTPException(404, "Unbekannte Antwort")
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

    @api.post("/quizzes")
    def start_quiz(body: QuizIn, user: CurrentUser) -> Progress:
        """The new quiz is the first one in the answer. Its reviews are saved one by one, so nothing gets lost."""
        if not set(body.weeks) <= weeks.keys():
            raise HTTPException(404, "Unbekannte Semesterwoche")
        with db.transaction(path) as conn:
            conn.execute(
                "INSERT INTO quizzes (user, at, weeks, total) VALUES (?, ?, ?, ?)",
                (str(user.id), now().isoformat(), ",".join(body.weeks), body.total),
            )
            return progress(conn, user)

    @api.post("/runs/restart")
    def restart_run(body: RestartIn, user: CurrentUser) -> Progress:
        """Repeat a week. What was learned stays: only the run is reset, not the reviews."""
        if body.week not in weeks:
            raise HTTPException(404, "Unbekannte Semesterwoche")
        with db.transaction(path) as conn:
            conn.executemany(
                "DELETE FROM runs WHERE user = ? AND card = ?"
                " AND (? OR review IN (SELECT id FROM reviews WHERE NOT correct))",
                [(str(user.id), card, body.all) for card in weeks[body.week]],
            )
            conn.execute(
                "INSERT INTO repeats VALUES (?, ?, 1) ON CONFLICT (user, week) DO UPDATE SET count = count + 1",
                (str(user.id), body.week),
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
    print(f"AE-Trainer läuft auf {settings.public_url}/  (beenden mit Ctrl+C)", flush=True)
    uvicorn.run(app, host=settings.bind, port=settings.port, log_level="warning")

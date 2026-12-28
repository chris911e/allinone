"""SQLite access. One short-lived connection per request; the schema is created on first use.

Every row belongs to a user: the id from pps-access-manager.
"""

import sqlite3
from collections.abc import Iterator
from contextlib import closing, contextmanager
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS quizzes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user TEXT NOT NULL,
    at TEXT NOT NULL,
    weeks TEXT NOT NULL,
    total INTEGER NOT NULL
) STRICT;
-- Every answer. kind: card = flashcard, type = typed, choice = multiple choice, use = example sentence.
CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user TEXT NOT NULL,
    card INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('card', 'type', 'choice', 'use')),
    correct INTEGER NOT NULL CHECK (correct IN (0, 1)),
    at TEXT NOT NULL,
    quiz INTEGER REFERENCES quizzes (id)
) STRICT;
CREATE INDEX IF NOT EXISTS reviews_user ON reviews (user);
CREATE INDEX IF NOT EXISTS reviews_quiz ON reviews (quiz);
CREATE TABLE IF NOT EXISTS cards (
    user TEXT NOT NULL,
    id INTEGER NOT NULL,
    star INTEGER NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (user, id)
) STRICT;
-- Current run through each week: the cards already answered.
CREATE TABLE IF NOT EXISTS runs (
    user TEXT NOT NULL,
    card INTEGER NOT NULL,
    review INTEGER NOT NULL REFERENCES reviews (id) ON DELETE CASCADE,
    PRIMARY KEY (user, card)
) STRICT;
CREATE INDEX IF NOT EXISTS runs_review ON runs (review);
-- How often a week was repeated. 0 (no row) = first run, in the order of the PDF.
CREATE TABLE IF NOT EXISTS repeats (
    user TEXT NOT NULL,
    week TEXT NOT NULL,
    count INTEGER NOT NULL,
    PRIMARY KEY (user, week)
) STRICT;
"""


def init(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path)) as db:
        db.executescript(SCHEMA)


@contextmanager
def transaction(path: Path) -> Iterator[sqlite3.Connection]:
    """Commits on success, rolls back on an exception, always closes."""
    with closing(sqlite3.connect(path)) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys = ON")
        yield db

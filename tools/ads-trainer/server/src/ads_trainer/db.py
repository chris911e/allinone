"""SQLite access. One short-lived connection per request; the schema is created on first use.

Every row belongs to a user: the id from pps-access-manager.
"""

import sqlite3
from collections.abc import Iterator
from contextlib import closing, contextmanager
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS exams (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user TEXT NOT NULL,
    at TEXT NOT NULL,
    seconds INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user TEXT NOT NULL,
    card INTEGER NOT NULL,
    rating INTEGER NOT NULL CHECK (rating IN (0, 1, 2)),
    at TEXT NOT NULL,
    exam INTEGER REFERENCES exams (id)
) STRICT;
CREATE INDEX IF NOT EXISTS reviews_user ON reviews (user);
CREATE TABLE IF NOT EXISTS cards (
    user TEXT NOT NULL,
    id INTEGER NOT NULL,
    star INTEGER NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (user, id)
) STRICT;
CREATE TABLE IF NOT EXISTS cruise (
    user TEXT NOT NULL,
    card INTEGER NOT NULL,
    review INTEGER NOT NULL REFERENCES reviews (id) ON DELETE CASCADE,
    PRIMARY KEY (user, card)
) STRICT;
CREATE INDEX IF NOT EXISTS cruise_review ON cruise (review);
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

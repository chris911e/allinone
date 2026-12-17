"""Apply SQL migrations in order (python -m tracker_api.migrate). Runs as the schema owner, never as the API.

Each file in tracker_api/migrations runs once, in its own transaction, recorded with a checksum.
Editing an applied migration is refused: add a new file instead.
"""

import hashlib
import logging
import sys
import time
from importlib.resources import files

import psycopg
from psycopg import sql

from .config import DbSettings
from .logging_setup import setup_logging

log = logging.getLogger("tracker_api.migrate")

LOCK_KEY = 0x7472_6163_6B65_72  # pg_advisory_lock key ("tracker"), so two runners never overlap


def load_migrations() -> list[tuple[str, str]]:
    """(name, sql) pairs sorted by name."""
    folder = files("tracker_api") / "migrations"
    return sorted((f.name, f.read_text(encoding="utf-8")) for f in folder.iterdir() if f.name.endswith(".sql"))


def apply_migrations(conn: psycopg.Connection) -> list[str]:
    """Apply pending migrations on an autocommit connection; returns the names applied."""
    conn.execute("SELECT pg_advisory_lock(%s)", (LOCK_KEY,))
    try:
        conn.execute(
            """CREATE TABLE IF NOT EXISTS schema_migrations (
                 name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())"""
        )
        applied: dict[str, str] = dict(conn.execute("SELECT name, checksum FROM schema_migrations").fetchall())
        done: list[str] = []
        for name, body in load_migrations():
            checksum = hashlib.sha256(body.encode()).hexdigest()
            if name in applied:
                if applied[name] != checksum:
                    raise RuntimeError(f"migration {name} was changed after it was applied; add a new migration")
                continue
            log.info("applying migration", extra={"migration": name})
            with conn.transaction():
                conn.execute(sql.SQL(body))  # trusted file shipped with the package, never user input
                conn.execute("INSERT INTO schema_migrations (name, checksum) VALUES (%s, %s)", (name, checksum))
            done.append(name)
        return done
    finally:
        conn.execute("SELECT pg_advisory_unlock(%s)", (LOCK_KEY,))


def main() -> int:
    settings = DbSettings()  # values come from the environment
    setup_logging(settings.log_level)
    deadline = time.monotonic() + 60
    while True:
        try:
            with psycopg.connect(settings.conninfo, autocommit=True) as conn:
                done = apply_migrations(conn)
            log.info("migrations up to date", extra={"applied": done})
            return 0
        except psycopg.OperationalError as e:
            if time.monotonic() > deadline:
                log.error("database not reachable, giving up", extra={"error": str(e).splitlines()[0]})
                return 1
            log.warning("database not reachable yet, retrying", extra={"error": str(e).splitlines()[0]})
            time.sleep(2)
        except Exception:
            log.exception("migration failed")
            return 1


if __name__ == "__main__":
    sys.exit(main())

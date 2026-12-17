"""Connection pool. The API uses sync handlers (FastAPI runs them in a thread pool), so a sync pool fits."""

import logging

from psycopg_pool import ConnectionPool

from .config import DbSettings

log = logging.getLogger(__name__)


def create_pool(settings: DbSettings, *, min_size: int = 1, max_size: int = 5) -> ConnectionPool:
    """Open a pool without blocking startup on the database: requests fail with 503 until it is reachable."""
    pool = ConnectionPool(
        settings.conninfo,
        min_size=min_size,
        max_size=max_size,
        timeout=settings.db_connect_timeout_s,  # max wait for a free connection
        max_idle=300,
        reconnect_timeout=60,
        check=ConnectionPool.check_connection,
        open=False,
        name="tracker",
    )
    pool.open(wait=False)
    log.info("database pool opened", extra={"db_host": settings.db_host, "db_name": settings.db_name})
    return pool

"""FastAPI app: GET/PUT the tracker state, health check. Run: uvicorn tracker_api.app:create_app --factory"""

import logging
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from typing import Annotated, Any

import psycopg
from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from psycopg_pool import ConnectionPool
from starlette.concurrency import run_in_threadpool

from .config import ApiSettings
from .db import create_pool
from .errors import ApiError, error_response, install_error_handlers
from .logging_setup import setup_logging
from .middleware import BodySizeLimitMiddleware, RequestContextMiddleware
from .models import SaveRequest, SaveResponse, StateResponse
from .repository import VersionConflictError, load_state, save_state
from .security import FailedAuthLimiter, TokenAuth

log = logging.getLogger("tracker_api")


def create_app(
    settings: ApiSettings | None = None,
    pool_factory: Callable[[ApiSettings], ConnectionPool] | None = None,
) -> FastAPI:
    settings = settings or ApiSettings()  # values come from the environment
    setup_logging(settings.log_level)
    make_pool = pool_factory or (lambda s: create_pool(s, min_size=s.db_pool_min, max_size=s.db_pool_max))

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        app.state.pool = make_pool(settings)
        log.info("api started", extra={"cors_origins": settings.cors_origins, "docs": settings.enable_docs})
        try:
            yield
        finally:
            app.state.pool.close()
            log.info("api stopped")

    app = FastAPI(
        title="semester-tracker API",
        lifespan=lifespan,
        docs_url="/api/docs" if settings.enable_docs else None,
        redoc_url=None,
        openapi_url="/api/openapi.json" if settings.enable_docs else None,
    )
    install_error_handlers(app)

    auth = TokenAuth(
        settings.api_token.get_secret_value(), FailedAuthLimiter(settings.auth_max_failures, settings.auth_window_s)
    )
    Authorized = Annotated[None, Depends(auth)]  # noqa: N806  # type alias for route parameters

    def pool(request: Request) -> ConnectionPool:
        return request.app.state.pool  # type: ignore[no-any-return]

    @app.get("/api/health", include_in_schema=False)
    def health(request: Request) -> JSONResponse:
        """Liveness + database reachability. No auth, no details."""
        try:
            with pool(request).connection(timeout=2) as conn:
                conn.execute("SELECT 1")
        except psycopg.OperationalError:
            return error_response(503, "database_unavailable", "Datenbank nicht erreichbar.")
        return JSONResponse({"status": "ok"})

    @app.get("/api/state", response_model=StateResponse)
    def get_state(request: Request, _: Authorized) -> dict[str, Any]:
        with pool(request).connection() as conn:
            version, state = load_state(conn)
        log.info("state loaded", extra={"version": version})
        return {"version": version, "state": state}

    @app.put("/api/state", response_model=SaveResponse)
    async def put_state(request: Request, _: Authorized) -> dict[str, int]:
        content_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
        if content_type != "application/json":
            raise ApiError(415, "unsupported_media_type", "Erwartet application/json.")
        # Raw body + model_validate_json: strict JSON parsing, and BodySizeLimitMiddleware errors propagate.
        req = SaveRequest.model_validate_json(await request.body())

        def save() -> int:
            with pool(request).connection() as conn:
                return save_state(conn, req, history_keep=settings.history_keep)

        try:
            version = await run_in_threadpool(save)
        except VersionConflictError as e:
            log.info("save rejected: version conflict", extra={"base_version": req.version, "current": e.current})
            raise ApiError(
                409, "version_conflict", "Auf dem Server gibt es neuere Daten.", extra={"current_version": e.current}
            ) from None
        except psycopg.IntegrityError as e:
            # The models should catch everything first; reaching this means models and schema disagree.
            log.error(
                "save rejected by database constraint",
                extra={"constraint": getattr(e.diag, "constraint_name", None), "sqlstate": e.sqlstate},
            )
            raise ApiError(422, "invalid_request", "Die Daten verletzen eine Regel der Datenbank.") from None
        modules = sum(len(s.modules) for s in req.state.semesters)
        log.info("state saved", extra={"version": version, "semesters": len(req.state.semesters), "modules": modules})
        return {"version": version}

    # Order: the last added runs first. CORS outermost so even error responses carry CORS headers.
    app.add_middleware(BodySizeLimitMiddleware, max_bytes=settings.max_body_bytes)
    app.add_middleware(RequestContextMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["GET", "PUT"],
        allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
        expose_headers=["X-Request-ID", "Retry-After"],
        allow_credentials=False,  # bearer token in a header, no cookies: no CSRF surface
        max_age=600,
    )
    return app

"""One error shape for every failure: {"error": {"code", "message", "request_id", "details"?}}.

Clients never see stack traces, SQL, or echoed input. Unexpected errors are caught in RequestContextMiddleware
(middleware.py), logged once with a traceback and the request id, which the response also carries.
"""

import logging
from collections.abc import Mapping
from typing import Any

import psycopg
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from starlette.exceptions import HTTPException as StarletteHTTPException

from .logging_setup import request_id_var

log = logging.getLogger(__name__)

MAX_DETAILS = 20


class ApiError(Exception):
    """An expected error with a stable machine-readable code."""

    def __init__(
        self,
        status: int,
        code: str,
        message: str,
        *,
        headers: Mapping[str, str] | None = None,
        extra: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.headers = dict(headers or {})
        self.extra = extra or {}


def error_response(
    status: int, code: str, message: str, *, headers: Mapping[str, str] | None = None, **extra: Any
) -> JSONResponse:
    body: dict[str, Any] = {"code": code, "message": message, "request_id": request_id_var.get(), **extra}
    return JSONResponse({"error": body}, status_code=status, headers=dict(headers or {}))


def validation_details(errors: list[Any]) -> list[dict[str, str]]:
    """Location + message only. Pydantic's `input`/`ctx` would echo (possibly sensitive) request data."""
    out = []
    for e in errors[:MAX_DETAILS]:
        loc = ".".join(str(p) for p in e.get("loc", ()) if p != "body")
        out.append({"loc": loc[:200], "msg": str(e.get("msg", ""))[:300]})
    return out


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def _api_error(_: Request, exc: ApiError) -> JSONResponse:
        return error_response(exc.status, exc.code, exc.message, headers=exc.headers, **exc.extra)

    @app.exception_handler(RequestValidationError)
    async def _request_validation(_: Request, exc: RequestValidationError) -> JSONResponse:
        details = validation_details(list(exc.errors()))
        log.info("request rejected: validation", extra={"errors": len(exc.errors())})
        return error_response(422, "invalid_request", "Die Daten sind ungültig.", details=details)

    @app.exception_handler(ValidationError)
    async def _model_validation(_: Request, exc: ValidationError) -> JSONResponse:
        details = validation_details(list(exc.errors()))
        log.info("request rejected: validation", extra={"errors": exc.error_count()})
        return error_response(422, "invalid_request", "Die Daten sind ungültig.", details=details)

    @app.exception_handler(StarletteHTTPException)
    async def _http(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        codes = {404: "not_found", 405: "method_not_allowed"}
        message = {404: "Nicht gefunden.", 405: "Methode nicht erlaubt."}.get(exc.status_code, "Fehler.")
        return error_response(
            exc.status_code, codes.get(exc.status_code, "http_error"), message, headers=getattr(exc, "headers", None)
        )

    @app.exception_handler(psycopg.OperationalError)
    async def _db_down(_: Request, exc: psycopg.OperationalError) -> JSONResponse:
        log.error("database unavailable", extra={"error": str(exc).splitlines()[0] if str(exc) else type(exc).__name__})
        return error_response(503, "database_unavailable", "Datenbank nicht erreichbar.", headers={"Retry-After": "5"})

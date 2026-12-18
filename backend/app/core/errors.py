"""Standard error envelope and exception handlers.

Every non-2xx response from this API has the shape documented in docs/api-contracts.md:

    {"error": {"code": "not_found", "message": "...", "details": {...} | null}}
"""

import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import OperationalError
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.contracts.common import ErrorBody, ErrorCode, ErrorResponse

logger = logging.getLogger("app.errors")


class AppError(Exception):
    """Raise this from any endpoint or service to return the standard error envelope."""

    def __init__(
        self,
        status_code: int,
        code: ErrorCode,
        message: str,
        details: dict | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details


def not_found(entity: str, entity_id: str) -> AppError:
    return AppError(404, "not_found", f"{entity} '{entity_id}' was not found.", {"id": entity_id})


# Linear prototype issues that own each placeholder endpoint.
PROTOTYPE_ISSUES: dict[str, tuple[str, str]] = {
    "P02": ("Aiman", "Implement AI teaching conversation"),
    "P07": ("Khizer", "Implement lesson recording upload"),
    "P08": ("Khizer", "Implement transcription and teaching summaries"),
    "P09": ("Khizer", "Build teacher virtual TA Q&A over recordings"),
    "P10": ("Khizer", "Build basic teaching feedback and class insights"),
}


def not_implemented(issue: str) -> AppError:
    """HTTP 501 for contract endpoints whose behaviour belongs to a Linear issue not built yet."""
    owner, title = PROTOTYPE_ISSUES[issue]
    return AppError(
        501,
        "not_implemented",
        f"Not implemented yet. This endpoint's contract is fixed; behaviour is delivered by "
        f"{issue} ({title}).",
        {"issue": issue, "owner": owner},
    )


def _envelope(status: int, code: ErrorCode, message: str, details: dict | None) -> JSONResponse:
    body = ErrorResponse(error=ErrorBody(code=code, message=message, details=details))
    return JSONResponse(status_code=status, content=body.model_dump(mode="json"))


_HTTP_CODES: dict[int, ErrorCode] = {
    400: "bad_request",
    403: "forbidden",
    404: "not_found",
    405: "bad_request",
    409: "conflict",
    413: "bad_request",
    501: "not_implemented",
    503: "service_unavailable",
}


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def _app_error(_: Request, exc: AppError) -> JSONResponse:
        return _envelope(exc.status_code, exc.code, exc.message, exc.details)

    @app.exception_handler(RequestValidationError)
    async def _validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
        errors = [
            {"loc": list(e.get("loc", [])), "msg": e.get("msg", ""), "type": e.get("type", "")}
            for e in exc.errors()
        ]
        return _envelope(422, "validation_error", "Request validation failed.", {"errors": errors})

    @app.exception_handler(StarletteHTTPException)
    async def _http_error(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = _HTTP_CODES.get(exc.status_code, "bad_request")
        return _envelope(exc.status_code, code, str(exc.detail), None)

    @app.exception_handler(OperationalError)
    async def _database_error(_: Request, exc: OperationalError) -> JSONResponse:
        if "locked" in str(exc.orig).lower() or "busy" in str(exc.orig).lower():
            logger.warning("Database busy; asked the client to retry")
            return _envelope(
                503,
                "service_unavailable",
                "The server is busy right now. Please try again in a moment.",
                {"reason": "database_busy", "retry_after_seconds": 2},
            )
        logger.exception("Database error", exc_info=exc)
        return _envelope(500, "internal_error", "An unexpected error occurred.", None)

    @app.exception_handler(Exception)
    async def _unhandled(_: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled error", exc_info=exc)
        return _envelope(500, "internal_error", "An unexpected error occurred.", None)

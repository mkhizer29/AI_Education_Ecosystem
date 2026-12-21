"""Logging setup and the request middleware: tracing, timing, safe failures (S07).

`RequestMiddleware` replaces the earlier timing-only middleware:
- gives every request an ID, returned as `X-Request-ID` and added to every log line;
- records the route template, status and duration (never query strings or bodies);
- turns an unhandled error into the standard 500 envelope *inside* the CORS layer, so browsers show
  the error instead of "can't reach the backend";
- refuses huge non-upload bodies before they are read, and adds basic security headers.
"""

import logging
import time
from typing import Any

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.contracts.common import ErrorBody, ErrorResponse
from app.core.telemetry import (
    REQUEST_ID_HEADER,
    RequestRecord,
    Telemetry,
    current_request_id,
    new_request_id,
    request_context,
)

logger = logging.getLogger("app")

MAX_BODY_BYTES = 5 * 1024 * 1024  # JSON bodies; file uploads have their own limits
SLOW_REQUEST_MS = 3_000
SECURITY_HEADERS = (
    (b"x-content-type-options", b"nosniff"),
    (b"x-frame-options", b"DENY"),
    (b"referrer-policy", b"no-referrer"),
)

_base_record_factory = logging.getLogRecordFactory()


def _record_factory(*args: Any, **kwargs: Any) -> logging.LogRecord:
    record = _base_record_factory(*args, **kwargs)
    record.request_id = current_request_id() or "-"
    return record


def configure_logging(level: str) -> None:
    logging.setLogRecordFactory(_record_factory)
    logging.basicConfig(
        level=level.upper(),
        format="%(asctime)s %(levelname)-7s [%(request_id)s] %(name)s: %(message)s",
    )


class RequestMiddleware:
    def __init__(self, app: ASGIApp, *, telemetry: Telemetry) -> None:
        self.app, self.telemetry = app, telemetry

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = {name: value for name, value in scope["headers"]}
        offered = headers.get(REQUEST_ID_HEADER.lower().encode(), b"").decode("latin-1")
        request_id = new_request_id(offered)
        started = time.perf_counter()
        status = 0

        async def traced(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                present = {name.lower() for name, _ in message.get("headers", [])}
                extra = [h for h in SECURITY_HEADERS if h[0] not in present]
                extra.append((REQUEST_ID_HEADER.lower().encode(), request_id.encode()))
                message = {**message, "headers": [*message.get("headers", []), *extra]}
            await send(message)
            if message["type"] == "http.response.body" and not message.get("more_body"):
                self._finished(scope, status, started)  # before any background task runs

        with request_context(request_id):
            if self._too_large(scope, headers):
                await _send_error(traced, 413, "bad_request", "The request body is too large.")
                return
            try:
                await self.app(scope, receive, traced)
            except Exception:
                logger.exception("Unhandled error in %s %s", scope["method"], _route(scope))
                if status:  # the response already started: nothing safe can be sent
                    raise
                await _send_error(traced, 500, "internal_error", "An unexpected error occurred.")

    @staticmethod
    def _too_large(scope: Scope, headers: dict[bytes, bytes]) -> bool:
        if headers.get(b"content-type", b"").lower().startswith(b"multipart/form-data"):
            return False
        try:
            return int(headers.get(b"content-length", b"0")) > MAX_BODY_BYTES
        except ValueError:
            return False

    def _finished(self, scope: Scope, status: int, started: float) -> None:
        ms = (time.perf_counter() - started) * 1000
        route = _route(scope)
        self.telemetry.add_request(RequestRecord(time.time(), scope["method"], route, status, ms))
        level = logging.WARNING if ms > SLOW_REQUEST_MS else logging.INFO
        # %r keeps control characters in a path from forging log lines.
        logger.log(level, "%s %r -> %s (%.1f ms)", scope["method"], scope["path"], status, ms)


def _route(scope: Scope) -> str:
    """The path with parameter names for values, so requests with different IDs group together.

    Built from the matched parameters, because routes of included routers don't know their prefix.
    """
    if scope.get("endpoint") is None:
        return "(no route)"
    names = {str(value): f"{{{name}}}" for name, value in scope.get("path_params", {}).items()}
    return "/".join(names.get(part, part) for part in scope["path"].split("/"))


async def _send_error(send: Send, status: int, code: str, message: str) -> None:
    body = ErrorResponse(error=ErrorBody(code=code, message=message)).model_dump_json().encode()
    await send(
        {
            "type": "http.response.start",
            "status": status,
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(body)).encode()),
            ],
        }
    )
    await send({"type": "http.response.body", "body": body})

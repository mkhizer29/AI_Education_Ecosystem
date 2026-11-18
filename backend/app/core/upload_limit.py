"""Reject oversized upload requests before the multipart body is read.

Starlette spools file parts to a temporary file before the endpoint runs, so without this guard a
huge upload would be fully received (and written to the temp dir) before being rejected. This
checks the declared `Content-Length` only; the exact per-file limit is still enforced while the
file is copied (see `app/domains/teacher/recording_service.py`).
"""

from starlette.types import ASGIApp, Receive, Scope, Send

from app.contracts.common import ErrorBody, ErrorResponse

# Allowance for multipart boundaries and the other form fields on top of the file itself.
FORM_OVERHEAD_BYTES = 1024 * 1024


class UploadSizeLimitMiddleware:
    def __init__(self, app: ASGIApp, *, paths: set[str], max_file_mb: int) -> None:
        self.app = app
        self.paths = paths
        self.max_file_mb = max_file_mb
        self.max_request_bytes = max_file_mb * 1024 * 1024 + FORM_OVERHEAD_BYTES

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (
            scope["type"] == "http"
            and scope["method"] == "POST"
            and scope["path"].rstrip("/") in self.paths
            and self._declared_length(scope) > self.max_request_bytes
        ):
            await self._reject(send)
            return
        await self.app(scope, receive, send)

    @staticmethod
    def _declared_length(scope: Scope) -> int:
        for name, value in scope["headers"]:
            if name == b"content-length":
                try:
                    return int(value)
                except ValueError:
                    return 0
        return 0

    async def _reject(self, send: Send) -> None:
        message = f"The file is larger than the {self.max_file_mb} MB upload limit."
        body = ErrorResponse(
            error=ErrorBody(
                code="bad_request",
                message=message,
                details={
                    "errors": [{"loc": ["body", "file"], "msg": message, "type": "file_too_large"}]
                },
            )
        ).model_dump_json()
        await send(
            {
                "type": "http.response.start",
                "status": 413,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode()),
                    (b"connection", b"close"),
                ],
            }
        )
        await send({"type": "http.response.body", "body": body.encode()})

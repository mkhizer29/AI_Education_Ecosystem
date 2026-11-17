"""Shared FastAPI dependencies and OpenAPI response declarations."""

from typing import Annotated, Any

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from app.contracts.common import ErrorResponse
from app.core.config import Settings
from app.db.session import get_db


def get_app_settings(request: Request) -> Settings:
    return request.app.state.settings


DbSession = Annotated[Session, Depends(get_db)]
AppSettings = Annotated[Settings, Depends(get_app_settings)]

# Declared on every router so the generated TypeScript types know the error envelope.
COMMON_ERROR_RESPONSES: dict[int | str, dict[str, Any]] = {
    404: {"model": ErrorResponse, "description": "Resource not found."},
    422: {"model": ErrorResponse, "description": "Request validation failed."},
    500: {"model": ErrorResponse, "description": "Unexpected server error."},
}
PLACEHOLDER_RESPONSES: dict[int | str, dict[str, Any]] = {
    501: {"model": ErrorResponse, "description": "Contract fixed; implementation pending."},
    503: {"model": ErrorResponse, "description": "Required AI provider is not configured."},
}

"""Operations endpoint (S07, FYP-64). Owner: Khizer. Logic: `service.py`."""

import secrets
from typing import Annotated

from fastapi import APIRouter, Header, Request

from app.api.deps import AppSettings
from app.contracts.ops import OpsStatus
from app.core.errors import AppError
from app.domains.ops import service

router = APIRouter(prefix="/ops", tags=["operations"])


def _authorize(settings: AppSettings, token: str | None) -> None:
    """Open during development. Otherwise needs OPS_TOKEN; without one it doesn't exist."""
    if settings.app_env != "production":
        return
    expected = settings.ops_token
    if not expected or not secrets.compare_digest((token or "").encode(), expected.encode()):
        raise AppError(404, "not_found", "Not Found")


@router.get(
    "/status",
    response_model=OpsStatus,
    summary="[S07] System status: components, alerts, latency, AI usage and jobs",
)
def get_status(
    request: Request,
    settings: AppSettings,
    x_ops_token: Annotated[str | None, Header()] = None,
) -> OpsStatus:
    _authorize(settings, x_ops_token)
    state = request.app.state
    return service.status(state.engine, state.session_factory, settings, state.telemetry)

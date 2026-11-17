from fastapi import APIRouter, Request

from app import __version__
from app.api.deps import AppSettings
from app.contracts.common import HealthResponse
from app.core.ai import ai_status
from app.db.base import utcnow
from app.db.session import database_ok

router = APIRouter(tags=["platform"])


@router.get("/health", response_model=HealthResponse, summary="Service health and configuration")
def health(request: Request, settings: AppSettings) -> HealthResponse:
    db_ok = database_ok(request.app.state.engine)
    return HealthResponse(
        status="ok" if db_ok else "degraded",
        service="ai-education-ecosystem-backend",
        version=__version__,
        environment=settings.app_env,
        database="ok" if db_ok else "error",
        ai=ai_status(settings),
        time=utcnow(),
    )

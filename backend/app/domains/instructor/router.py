"""Instructor endpoints — PLACEHOLDERS (HTTP 501). Owner: Kabeer (P02).

When implementing, call `require_llm(settings)` first so a missing key returns 503
`ai_not_configured`. Voice (P03) may run in the browser; if server-side speech endpoints are
needed, add them through a contract change (docs/team-workflow.md).
"""

from fastapi import APIRouter

from app.api.deps import PLACEHOLDER_RESPONSES, AppSettings, DbSession
from app.contracts.common import SessionId
from app.contracts.instructor import (
    LessonSession,
    StartLessonSessionRequest,
    StudentMessageRequest,
    StudentMessageResponse,
)
from app.core.errors import not_implemented

router = APIRouter(prefix="/instructor", tags=["instructor"], responses=PLACEHOLDER_RESPONSES)


@router.post(
    "/sessions",
    response_model=LessonSession,
    status_code=201,
    summary="[P02] Start a lesson session",
)
def start_session(body: StartLessonSessionRequest, db: DbSession) -> LessonSession:
    raise not_implemented("P02")


@router.get(
    "/sessions/{session_id}",
    response_model=LessonSession,
    summary="[P02] Get a session with its message history",
)
def get_session(session_id: SessionId, db: DbSession) -> LessonSession:
    raise not_implemented("P02")


@router.post(
    "/sessions/{session_id}/messages",
    response_model=StudentMessageResponse,
    summary="[P02] Send a student message; returns the instructor reply",
)
def send_message(
    session_id: SessionId, body: StudentMessageRequest, db: DbSession, settings: AppSettings
) -> StudentMessageResponse:
    raise not_implemented("P02")

"""Instructor endpoints (P02, owner Aiman). Logic lives in `service.py`; routers stay thin.

The route declarations (paths, models, summaries, declared responses) are unchanged from the
foundation so the shared OpenAPI contract and generated TypeScript types stay identical.
"""

from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.deps import PLACEHOLDER_RESPONSES, AppSettings, DbSession
from app.contracts.common import SessionId
from app.contracts.instructor import (
    LessonSession,
    StartLessonSessionRequest,
    StudentMessageRequest,
    StudentMessageResponse,
)

from . import service
from .llm import ModelFactory, get_model_factory

router = APIRouter(prefix="/instructor", tags=["instructor"], responses=PLACEHOLDER_RESPONSES)


@router.post(
    "/sessions",
    response_model=LessonSession,
    status_code=201,
    summary="[P02] Start a lesson session",
)
def start_session(
    body: StartLessonSessionRequest,
    db: DbSession,
    settings: AppSettings,
    model_factory: Annotated[ModelFactory, Depends(get_model_factory)],
) -> LessonSession:
    return service.start_session(db, body, settings, model_factory)


@router.get(
    "/sessions/{session_id}",
    response_model=LessonSession,
    summary="[P02] Get a session with its message history",
)
def get_session(session_id: SessionId, db: DbSession) -> LessonSession:
    return service.get_session(db, session_id)


@router.post(
    "/sessions/{session_id}/messages",
    response_model=StudentMessageResponse,
    summary="[P02] Send a student message; returns the instructor reply",
)
def send_message(
    session_id: SessionId,
    body: StudentMessageRequest,
    db: DbSession,
    settings: AppSettings,
    model_factory: Annotated[ModelFactory, Depends(get_model_factory)],
) -> StudentMessageResponse:
    return service.send_message(db, session_id, body, settings, model_factory)

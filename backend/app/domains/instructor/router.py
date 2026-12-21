"""Instructor endpoints (P02, owner Aiman). Logic lives in `service.py`; routers stay thin.

The route declarations (paths, models, summaries, declared responses) are unchanged from the
foundation so the shared OpenAPI contract and generated TypeScript types stay identical.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.api.deps import PLACEHOLDER_RESPONSES, AppSettings, DbSession
from app.contracts.common import SessionId, StudentId
from app.contracts.instructor import (
    LessonSession,
    StartLessonSessionRequest,
    StudentMessageRequest,
    StudentMessageResponse,
)
from app.contracts.notebook import LessonReview, MyNotes, SavedLessonList, SaveMyNotesRequest
from app.contracts.student_actions import StudentActionList
from app.domains.tutor import service as tutor_service

from . import notebook, service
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
def get_session(
    session_id: SessionId,
    db: DbSession,
    student_id: Annotated[
        StudentId | None,
        Query(description="When given, the session must belong to this student (else 404)."),
    ] = None,
) -> LessonSession:
    if student_id is not None:
        notebook.owned_session(db, session_id, student_id)
    return service.get_session(db, session_id)


@router.get(
    "/sessions/{session_id}/actions",
    response_model=StudentActionList,
    summary="[FYP-25] Everything the student did in a lesson: typed, spoken, board, widget",
)
def list_student_actions(
    session_id: SessionId, student_id: Annotated[StudentId, Query()], db: DbSession
) -> StudentActionList:
    return tutor_service.student_actions(db, session_id, student_id)


@router.get(
    "/students/{student_id}/lessons",
    response_model=SavedLessonList,
    summary="[FYP-27] The student's saved lessons, most recently active first",
)
def list_saved_lessons(student_id: StudentId, db: DbSession) -> SavedLessonList:
    return notebook.saved_lessons(db, student_id)


@router.get(
    "/sessions/{session_id}/review",
    response_model=LessonReview,
    summary="[FYP-27] A lesson's revision notebook: notes, summary, transcript, own notes",
)
def get_lesson_review(
    session_id: SessionId, student_id: Annotated[StudentId, Query()], db: DbSession
) -> LessonReview:
    return notebook.review(db, session_id, student_id)


@router.put(
    "/sessions/{session_id}/my-notes",
    response_model=MyNotes,
    summary="[FYP-27] Save the student's own notes for a lesson",
)
def save_my_notes(session_id: SessionId, body: SaveMyNotesRequest, db: DbSession) -> MyNotes:
    return notebook.save_my_notes(db, session_id, body)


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

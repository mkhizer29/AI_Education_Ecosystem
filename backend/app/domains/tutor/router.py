"""Adaptive tutor endpoints. Lesson turns themselves go through the P02 instructor routes
(`POST /instructor/sessions`, `POST /instructor/sessions/{id}/messages`)."""

from fastapi import APIRouter

from app.api.deps import DbSession
from app.contracts.common import ClassId, SessionId, StudentId, TeacherId, TopicId
from app.contracts.tutor import (
    ClassLearningSignals,
    StudentLearningMemory,
    TutorCatalog,
    TutorSessionState,
    UpdateTutorPreferencesRequest,
)

from . import personality, service, signals

router = APIRouter(tags=["tutor"])


@router.get(
    "/instructor/tutor/catalog",
    response_model=TutorCatalog,
    summary="[Tutor] Personalities and teaching styles the student can pick",
)
def get_catalog() -> TutorCatalog:
    return personality.catalog()


@router.get(
    "/instructor/sessions/{session_id}/tutor",
    response_model=TutorSessionState,
    summary="[Tutor] Plan progress, pending question and preferences of an adaptive session",
)
def get_tutor_state(session_id: SessionId, db: DbSession) -> TutorSessionState:
    return service.get_state(db, session_id)


@router.patch(
    "/instructor/sessions/{session_id}/tutor",
    response_model=TutorSessionState,
    summary="[Tutor] Change personality, teaching style, intensity, pace or custom instructions",
)
def update_tutor_preferences(
    session_id: SessionId, body: UpdateTutorPreferencesRequest, db: DbSession
) -> TutorSessionState:
    return service.update_preferences(db, session_id, body)


@router.get(
    "/students/{student_id}/topics/{topic_id}/learning-memory",
    response_model=StudentLearningMemory,
    summary="[Tutor] What the tutor remembers: mastery, misconceptions, pace, preferred style",
)
def get_learning_memory(
    student_id: StudentId, topic_id: TopicId, db: DbSession
) -> StudentLearningMemory:
    return service.learning_memory(db, student_id, topic_id)


@router.get(
    "/teacher/classes/{class_id}/topics/{topic_id}/learning-signals",
    response_model=ClassLearningSignals,
    summary="[Virtual TA] Students who need attention, from adaptive-tutor evidence",
)
def get_learning_signals(
    class_id: ClassId, topic_id: TopicId, db: DbSession, teacher_id: TeacherId | None = None
) -> ClassLearningSignals:
    return signals.class_signals(db, class_id, topic_id, teacher_id)

"""Instructor sessions: start, read and converse (P02).

Persistence: `instructor_sessions` + `instructor_messages` (see app/db/models/instructor.py).
A student message and its instructor reply are written together in one transaction, only
after a usable reply exists — a provider failure leaves the stored conversation untouched.
"""

import logging
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.contracts.instructor import (
    ChatMessage,
    LessonContext,
    LessonSession,
    StartLessonSessionRequest,
    StudentMessageRequest,
    StudentMessageResponse,
)
from app.core.config import Settings
from app.core.errors import AppError, not_found
from app.db.base import new_id, utcnow
from app.db.models import LessonMessageRow, LessonSessionRow, TutorSessionStateRow
from app.domains.tutor import service as tutor

from .context import lesson_for_objective, load_material, require_student, validate_context
from .llm import ModelFactory, provider_unavailable
from .prompts import build_system_prompt
from .replies import UnusableReplyError, parse_reply

logger = logging.getLogger("app.instructor")

# Conversation window sent to the model: enough to resolve "explain step 2 again" across
# several turns while bounding cost. Older messages stay stored and visible to the student.
MAX_HISTORY_MESSAGES = 20
MAX_HISTORY_CHARS_PER_MESSAGE = 4000


def _utc(value: datetime) -> datetime:
    """SQLite returns naive datetimes; every stored timestamp is UTC."""
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _context(row: LessonSessionRow, objective_id: str | None = None) -> LessonContext:
    return LessonContext(
        topic_id=row.topic_id,
        lesson_id=row.lesson_id,
        question_id=row.question_id,
        assignment_id=row.assignment_id,
        focus_misconception_id=row.focus_misconception_id,
        objective_id=objective_id,
    )


def _message(row: LessonMessageRow, turn: dict[str, Any] | None = None) -> ChatMessage:
    return ChatMessage.model_validate(
        {
            "message_id": row.id,
            "session_id": row.session_id,
            "role": row.role,
            "text": row.text,
            "input_mode": row.input_mode,
            "speech_text": row.speech_text,
            "whiteboard_actions": row.whiteboard_actions or [],
            "tutor": turn,
            "created_at": _utc(row.created_at),
        }
    )


def _session(db: Session, row: LessonSessionRow, messages: list[LessonMessageRow]) -> LessonSession:
    state_row = db.get(TutorSessionStateRow, row.id)
    turns = tutor.turns_for(db, row.id) if state_row is not None else {}
    return LessonSession(
        session_id=row.id,
        student_id=row.student_id,
        context=_context(
            row, ((state_row.state.get("plan_meta") or {}) if state_row else {}).get("objective_id")
        ),
        status=row.status,
        mode="adaptive" if state_row is not None else "chat",
        tutor=tutor.state_contract(row.id, state_row.state) if state_row is not None else None,
        messages=[_message(m, turns.get(m.id)) for m in messages],
        created_at=_utc(row.created_at),
    )


def _messages(db: Session, session_id: str) -> list[LessonMessageRow]:
    return list(
        db.scalars(
            select(LessonMessageRow)
            .where(LessonMessageRow.session_id == session_id)
            .order_by(LessonMessageRow.position)
        )
    )


def start_session(
    db: Session,
    body: StartLessonSessionRequest,
    settings: Settings | None = None,
    model_factory: ModelFactory | None = None,
) -> LessonSession:
    """Adaptive sessions (the default) open with the tutor's first teaching turn."""
    require_student(db, body.student_id)
    validate_context(db, body.student_id, body.context)
    ctx = body.context
    lesson_id = ctx.lesson_id
    if lesson_id is None and ctx.objective_id is not None:
        # Learn this objective: the lesson that teaches it (else one is planned around it).
        lesson_id = lesson_for_objective(db, ctx.topic_id, ctx.objective_id)
    row = LessonSessionRow(
        id=new_id("ses"),
        student_id=body.student_id,
        topic_id=ctx.topic_id,
        lesson_id=lesson_id,
        question_id=ctx.question_id,
        assignment_id=ctx.assignment_id,
        focus_misconception_id=ctx.focus_misconception_id,
        status="active",
    )
    db.add(row)
    if body.mode == "adaptive":
        # Not flushed yet: the opening message may wait for an AI provider, and an open write
        # transaction would block every other write meanwhile ("database is locked").
        tutor.open_session(
            db, row, body.preferences, settings, model_factory, objective_id=ctx.objective_id
        )
    db.commit()
    return _session(db, row, _messages(db, row.id))


def get_session(db: Session, session_id: str) -> LessonSession:
    row = db.get(LessonSessionRow, session_id)
    if row is None:
        raise not_found("Session", session_id)
    return _session(db, row, _messages(db, session_id))


def _history_for_model(history: list[LessonMessageRow]) -> list[dict[str, Any]]:
    """Recent turns as provider messages. Instructor turns include their board working so the
    model can resolve references such as "step 2"."""
    turns: list[dict[str, Any]] = []
    for m in history[-MAX_HISTORY_MESSAGES:]:
        content = m.text[:MAX_HISTORY_CHARS_PER_MESSAGE]
        if m.role == "instructor":
            board = [
                f"{a.get('label') or 'Line'}: {a['latex']}"
                for a in m.whiteboard_actions or []
                if a.get("type") == "write_math"
            ]
            if board:
                content += "\n\n[Whiteboard: " + "; ".join(board) + "]"
        turns.append(
            {"role": "assistant" if m.role == "instructor" else "user", "content": content}
        )
    while turns and turns[0]["role"] != "user":
        turns.pop(0)  # the provider requires the conversation to start with the student
    return turns


def send_message(
    db: Session,
    session_id: str,
    body: StudentMessageRequest,
    settings: Settings,
    model_factory: ModelFactory,
) -> StudentMessageResponse:
    session = db.get(LessonSessionRow, session_id)
    # A different student gets the same 404 as a missing session (no information leak).
    if session is None or session.student_id != body.student_id:
        raise not_found("Session", session_id)
    if session.status != "active":
        raise AppError(409, "conflict", "This lesson session has ended.", {"id": session_id})

    student_text = body.text.strip()
    if not student_text:
        raise AppError(
            422,
            "validation_error",
            "Request validation failed.",
            {
                "errors": [
                    {"loc": ["body", "text"], "msg": "Message is empty.", "type": "value_error"}
                ]
            },
        )

    if tutor.is_adaptive(db, session_id):
        return tutor.handle_message(
            db,
            session,
            student_text,
            body.input_mode,
            settings,
            model_factory,
            body.question_id,
            body.interruption,
            body.board_ref,
            body.client_at,
        )

    model = model_factory(settings)  # 503 ai_not_configured when credentials are missing
    material = load_material(db, _context(session))
    history = _messages(db, session_id)
    student_at = utcnow()

    raw = model.generate(
        system=build_system_prompt(material),
        messages=[*_history_for_model(history), {"role": "user", "content": student_text}],
    )
    try:
        reply = parse_reply(raw)
    except UnusableReplyError as exc:
        logger.warning("Unusable instructor reply for %s: %s", session_id, exc)
        raise provider_unavailable(
            "The AI instructor's reply couldn't be read. Please try again.", "unusable_reply"
        ) from exc

    last_position = db.scalar(
        select(func.max(LessonMessageRow.position)).where(LessonMessageRow.session_id == session_id)
    )
    next_position = 0 if last_position is None else last_position + 1
    student_row = LessonMessageRow(
        id=new_id("msg"),
        session_id=session_id,
        position=next_position,
        role="student",
        text=student_text,
        input_mode=body.input_mode,
        speech_text=None,
        whiteboard_actions=[],
        created_at=student_at,
    )
    instructor_row = LessonMessageRow(
        id=new_id("msg"),
        session_id=session_id,
        position=next_position + 1,
        role="instructor",
        text=reply.text,
        input_mode=None,
        speech_text=reply.speech_text,
        whiteboard_actions=reply.whiteboard_actions,
        created_at=utcnow(),
    )
    db.add_all([student_row, instructor_row])
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise AppError(
            409,
            "conflict",
            "Another message was sent to this session at the same time. Please resend.",
            {"id": session_id},
        ) from exc
    return StudentMessageResponse(
        student_message=_message(student_row), instructor_message=_message(instructor_row)
    )

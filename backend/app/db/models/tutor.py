"""Adaptive tutor: session state, per-message turn data, learning memory and learning events.

New tables only (no change to existing tables), so `create_all` adds them to an existing local
database on the next backend start and no reseed is needed. A lesson session is adaptive exactly
when it has a `tutor_session_states` row; older sessions stay in P02 chat mode.
"""

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, DateTime, Float, ForeignKey, Index, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin, utcnow


class TutorSessionStateRow(TimestampMixin, Base):
    """Engine state of one adaptive session (plan, unit progress, pending question + answer key).

    The answer key lives only here, server side; it is never serialised to the client."""

    __tablename__ = "tutor_session_states"

    session_id: Mapped[str] = mapped_column(ForeignKey("instructor_sessions.id"), primary_key=True)
    state: Mapped[dict[str, Any]] = mapped_column(JSON)


class TutorMessageTurnRow(Base):
    """The `TutorTurn` of one instructor message (move, assessment, ordered events)."""

    __tablename__ = "tutor_message_turns"

    message_id: Mapped[str] = mapped_column(ForeignKey("instructor_messages.id"), primary_key=True)
    session_id: Mapped[str] = mapped_column(ForeignKey("instructor_sessions.id"), index=True)
    turn: Mapped[dict[str, Any]] = mapped_column(JSON)


class TutorLearningProfileRow(TimestampMixin, Base):
    """Long-lived learning memory of one student on one topic (see `StudentLearningMemory`)."""

    __tablename__ = "tutor_learning_profiles"
    __table_args__ = (UniqueConstraint("student_id", "topic_id"),)

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    student_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    topic_id: Mapped[str] = mapped_column(ForeignKey("topics.id"), index=True)
    data: Mapped[dict[str, Any]] = mapped_column(JSON)


class TutorLearningEventRow(Base):
    """Append-only learning evidence from adaptive sessions.

    Read by P15 evidence/class insights (misconceptions) and by the teacher learning signals.
    kinds: answer, misconception, hint, reteach, alternative_request, unit_mastered, struggle,
    session_completed."""

    __tablename__ = "tutor_learning_events"
    __table_args__ = (Index("ix_tutor_events_student_topic", "student_id", "topic_id"),)

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    student_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    topic_id: Mapped[str] = mapped_column(ForeignKey("topics.id"), index=True)
    session_id: Mapped[str] = mapped_column(ForeignKey("instructor_sessions.id"), index=True)
    kind: Mapped[str] = mapped_column(String(32), index=True)
    unit_id: Mapped[str | None] = mapped_column(String(80))
    concept_id: Mapped[str | None] = mapped_column(ForeignKey("concepts.id"))
    misconception_id: Mapped[str | None] = mapped_column(
        ForeignKey("misconceptions.id"), index=True
    )
    verdict: Mapped[str | None] = mapped_column(String(24))
    value: Mapped[float | None] = mapped_column(Float)
    message: Mapped[str | None] = mapped_column(Text)
    detail: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class StudentActionRow(Base):
    """One thing the student did in a lesson, in any modality (FYP-25): the `StudentAction`
    contract as stored, with the columns it is looked up by."""

    __tablename__ = "student_actions"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    session_id: Mapped[str] = mapped_column(ForeignKey("instructor_sessions.id"), index=True)
    student_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    message_id: Mapped[str] = mapped_column(ForeignKey("instructor_messages.id"))
    modality: Mapped[str] = mapped_column(String(16))
    action: Mapped[dict[str, Any]] = mapped_column(JSON)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

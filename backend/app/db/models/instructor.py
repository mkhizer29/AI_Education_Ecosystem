"""Student AI instructor: lesson sessions and their chat messages (P02, owner Aiman).

New tables only — no existing table changes. `create_all` adds them to an existing local
database on the next backend start, so no reseed is needed.
"""

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin, utcnow


class LessonSessionRow(TimestampMixin, Base):
    """One lesson conversation. Columns mirror `LessonContext` so the context is preserved."""

    __tablename__ = "instructor_sessions"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    student_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    topic_id: Mapped[str] = mapped_column(ForeignKey("topics.id"), index=True)
    lesson_id: Mapped[str | None] = mapped_column(ForeignKey("lessons.id"))
    question_id: Mapped[str | None] = mapped_column(ForeignKey("questions.id"))
    assignment_id: Mapped[str | None] = mapped_column(ForeignKey("revision_assignments.id"))
    focus_misconception_id: Mapped[str | None] = mapped_column(ForeignKey("misconceptions.id"))
    status: Mapped[str] = mapped_column(String(16), default="active")  # "active" | "ended"


class LessonMessageRow(Base):
    """A student or instructor message. `position` gives a stable chronological order."""

    __tablename__ = "instructor_messages"
    __table_args__ = (UniqueConstraint("session_id", "position"),)

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    session_id: Mapped[str] = mapped_column(ForeignKey("instructor_sessions.id"), index=True)
    position: Mapped[int] = mapped_column(Integer)
    role: Mapped[str] = mapped_column(String(16))  # "student" | "instructor"
    text: Mapped[str] = mapped_column(Text)
    input_mode: Mapped[str | None] = mapped_column(String(16))
    speech_text: Mapped[str | None] = mapped_column(Text)
    # Validated `WhiteboardAction` dicts, exactly as returned to the client.
    whiteboard_actions: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class StudentLessonNoteRow(Base):
    """The student's own revision notes for one lesson session (FYP-27). One row per session,
    owned by the session's student; created on first save."""

    __tablename__ = "student_lesson_notes"

    session_id: Mapped[str] = mapped_column(ForeignKey("instructor_sessions.id"), primary_key=True)
    student_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    text: Mapped[str] = mapped_column(Text, default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

"""Teacher-assigned revision (P10 creates, P15 stores, student side opens)."""

from typing import Any

from sqlalchemy import JSON, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin


class RevisionAssignmentRow(TimestampMixin, Base):
    __tablename__ = "revision_assignments"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    teacher_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    class_id: Mapped[str] = mapped_column(ForeignKey("classes.id"), index=True)
    student_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    topic_id: Mapped[str] = mapped_column(ForeignKey("topics.id"), index=True)
    # AssignmentTarget as JSON: {"type": "practice"|"lesson", "question_ids": [...], ...}
    target: Mapped[dict[str, Any]] = mapped_column(JSON)
    focus_misconception_id: Mapped[str | None] = mapped_column(ForeignKey("misconceptions.id"))
    note: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16), default="assigned", index=True)

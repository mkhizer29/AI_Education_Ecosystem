"""Logged adaptive decisions (A06). New table only: create_all() adds it without a reset."""

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, DateTime, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, utcnow


class InstructionalDecisionRow(Base):
    """One policy decision with the exact inputs it was based on (for review and evaluation)."""

    __tablename__ = "instructional_decisions"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    student_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    topic_id: Mapped[str] = mapped_column(ForeignKey("topics.id"), index=True)
    session_id: Mapped[str | None] = mapped_column(String(80))
    action: Mapped[str] = mapped_column(String(32))
    rule: Mapped[str] = mapped_column(String(32))
    reason: Mapped[str] = mapped_column(Text)
    concept_id: Mapped[str | None] = mapped_column(ForeignKey("concepts.id"))
    misconception_id: Mapped[str | None] = mapped_column(ForeignKey("misconceptions.id"))
    lesson_id: Mapped[str | None] = mapped_column(ForeignKey("lessons.id"))
    question_ids: Mapped[list[str]] = mapped_column(JSON, default=list)
    next_topic_id: Mapped[str | None] = mapped_column(ForeignKey("topics.id"))
    inputs: Mapped[dict[str, Any]] = mapped_column(JSON)
    policy_version: Mapped[str] = mapped_column(String(32))
    mastery_model_version: Mapped[str] = mapped_column(String(32))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, index=True
    )

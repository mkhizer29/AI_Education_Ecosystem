"""Student practice attempts, submitted steps and hints (P13–P15 fill these in)."""

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin, utcnow


class AttemptRow(TimestampMixin, Base):
    __tablename__ = "attempts"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    student_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    question_id: Mapped[str] = mapped_column(ForeignKey("questions.id"), index=True)
    topic_id: Mapped[str] = mapped_column(ForeignKey("topics.id"), index=True)
    assignment_id: Mapped[str | None] = mapped_column(
        ForeignKey("revision_assignments.id"), index=True
    )
    mode: Mapped[str] = mapped_column(String(16), default="guided")
    status: Mapped[str] = mapped_column(String(16), default="in_progress")
    annotations: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class AttemptStepRow(Base):
    """One submitted step plus its checker result (columns mirror StepCheckResult)."""

    __tablename__ = "attempt_steps"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    attempt_id: Mapped[str] = mapped_column(ForeignKey("attempts.id"), index=True)
    step_index: Mapped[int] = mapped_column(Integer)
    expression: Mapped[str] = mapped_column(Text)
    input_format: Mapped[str] = mapped_column(String(16), default="plain")
    latex: Mapped[str | None] = mapped_column(Text)
    verdict: Mapped[str | None] = mapped_column(String(16))
    is_final_answer: Mapped[bool] = mapped_column(default=False)
    confidence: Mapped[float | None] = mapped_column(Float)
    misconception_id: Mapped[str | None] = mapped_column(
        ForeignKey("misconceptions.id"), index=True
    )
    misconception_confidence: Mapped[float | None] = mapped_column(Float)
    feedback: Mapped[str | None] = mapped_column(Text)
    method: Mapped[str | None] = mapped_column(String(16))
    submitted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class HintRow(Base):
    __tablename__ = "hints"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    attempt_id: Mapped[str] = mapped_column(ForeignKey("attempts.id"), index=True)
    step_id: Mapped[str | None] = mapped_column(ForeignKey("attempt_steps.id"))
    hint_level: Mapped[int] = mapped_column(Integer)
    text: Mapped[str] = mapped_column(Text)
    misconception_id: Mapped[str | None] = mapped_column(ForeignKey("misconceptions.id"))
    reveals_answer: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

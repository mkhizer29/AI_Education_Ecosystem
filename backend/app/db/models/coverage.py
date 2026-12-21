"""Lesson plans and coverage reports (T03). New tables only: nothing needs a reset."""

from typing import Any

from sqlalchemy import JSON, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin


class LessonPlanRow(TimestampMixin, Base):
    """Objectives the teacher planned for a recording: [{objective_id, text}]."""

    __tablename__ = "lesson_plans"

    recording_id: Mapped[str] = mapped_column(ForeignKey("recordings.id"), primary_key=True)
    objectives: Mapped[list[dict[str, Any]]] = mapped_column(JSON)


class LessonCoverageRow(TimestampMixin, Base):
    """Latest coverage report of a recording. A failed run keeps the previous report."""

    __tablename__ = "lesson_coverage"

    recording_id: Mapped[str] = mapped_column(ForeignKey("recordings.id"), primary_key=True)
    status: Mapped[str] = mapped_column(String(16), index=True)
    error_code: Mapped[str | None] = mapped_column(String(50))
    error_message: Mapped[str | None] = mapped_column(Text)
    plan_hash: Mapped[str | None] = mapped_column(String(64))  # plan the report was made from
    report: Mapped[dict[str, Any] | None] = mapped_column(JSON)

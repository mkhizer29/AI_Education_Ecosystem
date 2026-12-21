"""Past-paper studio (E01, FYP-28): papers, their question map and student sessions.

New tables only: `create_all` adds them to an existing database, nothing needs a reset.
"""

from datetime import datetime
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin, utcnow


class PaperRow(TimestampMixin, Base):
    __tablename__ = "papers"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    title: Mapped[str] = mapped_column(String(300))
    series: Mapped[str] = mapped_column(String(120))
    board_id: Mapped[str] = mapped_column(ForeignKey("boards.id"), index=True)
    subject_id: Mapped[str] = mapped_column(ForeignKey("subjects.id"), index=True)
    topic_ids: Mapped[list[str]] = mapped_column(JSON, default=list)
    format: Mapped[str] = mapped_column(String(16))  # pdf | structured
    status: Mapped[str] = mapped_column(String(16), index=True)  # draft | published | withdrawn
    page_count: Mapped[int] = mapped_column(Integer)
    duration_minutes: Mapped[int | None] = mapped_column(Integer)
    instructions: Mapped[list[str]] = mapped_column(JSON, default=list)
    # PaperSource: kind, attribution, license, permission_reference.
    source: Mapped[dict[str, Any]] = mapped_column(JSON)
    created_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"), index=True)
    # PDF papers only. `seed` files live in backend/seed/papers/, `uploads` under
    # FILE_STORAGE_DIR. The path is relative to that root and never sent to clients.
    file_root: Mapped[str | None] = mapped_column(String(16))
    storage_path: Mapped[str | None] = mapped_column(String(500))
    original_filename: Mapped[str | None] = mapped_column(String(300))
    size_bytes: Mapped[int | None] = mapped_column(Integer)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PaperQuestionRow(Base):
    __tablename__ = "paper_questions"

    id: Mapped[str] = mapped_column(String(100), primary_key=True)
    paper_id: Mapped[str] = mapped_column(ForeignKey("papers.id"), index=True)
    position: Mapped[int] = mapped_column(Integer)
    number: Mapped[str] = mapped_column(String(20))
    page: Mapped[int] = mapped_column(Integer)
    marks: Mapped[int] = mapped_column(Integer)
    question_id: Mapped[str | None] = mapped_column(ForeignKey("questions.id"), index=True)
    topic_id: Mapped[str | None] = mapped_column(ForeignKey("topics.id"))
    prompt: Mapped[str | None] = mapped_column(Text)
    prompt_latex: Mapped[str | None] = mapped_column(Text)
    region: Mapped[dict[str, float] | None] = mapped_column(JSON)


class PaperSessionRow(TimestampMixin, Base):
    """A student's attempt at a paper in one mode (E01; modes and attempts from E05).

    E05 changed this table (mode, attempt, status, timing). It only exists on the M3 branch; a
    database made before E05 needs `python -m app.scripts.reset_paper_tables` once.
    """

    __tablename__ = "paper_sessions"
    __table_args__ = (
        UniqueConstraint("paper_id", "student_id", "mode", "attempt", name="uq_paper_session"),
    )

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    paper_id: Mapped[str] = mapped_column(ForeignKey("papers.id"), index=True)
    student_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    current_page: Mapped[int] = mapped_column(Integer, default=1)
    zoom: Mapped[int] = mapped_column(Integer, default=100)
    # {paper_question_id: {"text": str, "updated_at": iso8601}}
    answers: Mapped[dict[str, dict[str, str]]] = mapped_column(JSON, default=dict)
    saved_pages: Mapped[list[int]] = mapped_column(JSON, default=list)
    version: Mapped[int] = mapped_column(Integer, default=1)
    mode: Mapped[str] = mapped_column(String(8), default="guided")
    attempt: Mapped[int] = mapped_column(Integer, default=1)
    status: Mapped[str] = mapped_column(String(16), default="in_progress")
    # {"hints_allowed": bool, "instant_feedback": bool}
    settings: Mapped[dict[str, bool]] = mapped_column(JSON, default=dict)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    deadline_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    submit_reason: Mapped[str | None] = mapped_column(String(16))


class PaperInkPageRow(Base):
    """One page of a student's annotation layer (E02). Marks are replaced as a whole per save."""

    __tablename__ = "paper_ink_pages"
    __table_args__ = (UniqueConstraint("session_id", "page", name="uq_paper_ink_page"),)

    id: Mapped[str] = mapped_column(String(100), primary_key=True)
    session_id: Mapped[str] = mapped_column(ForeignKey("paper_sessions.id"), index=True)
    page: Mapped[int] = mapped_column(Integer)
    page_height: Mapped[float] = mapped_column(Float)
    marks: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    version: Mapped[int] = mapped_column(Integer, default=1)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class PaperInkSnapshotRow(Base):
    """A submitted, immutable copy of a page's marks (E02), read by later analysis (E03)."""

    __tablename__ = "paper_ink_snapshots"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    session_id: Mapped[str] = mapped_column(ForeignKey("paper_sessions.id"), index=True)
    paper_id: Mapped[str] = mapped_column(ForeignKey("papers.id"), index=True)
    student_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    page: Mapped[int] = mapped_column(Integer)
    paper_question_id: Mapped[str | None] = mapped_column(ForeignKey("paper_questions.id"))
    page_height: Mapped[float] = mapped_column(Float)
    marks: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    # PNG under FILE_STORAGE_DIR (relative path), if the client sent one. Never sent to clients.
    image_path: Mapped[str | None] = mapped_column(String(500))
    status: Mapped[str] = mapped_column(String(16), default="submitted")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class PaperAnalysisRow(Base):
    """A step-aware analysis of one question's working (E03). Immutable once written."""

    __tablename__ = "paper_analyses"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    session_id: Mapped[str] = mapped_column(ForeignKey("paper_sessions.id"), index=True)
    paper_id: Mapped[str] = mapped_column(ForeignKey("papers.id"), index=True)
    student_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    paper_question_id: Mapped[str] = mapped_column(ForeignKey("paper_questions.id"), index=True)
    source: Mapped[str] = mapped_column(String(16))
    snapshot_id: Mapped[str | None] = mapped_column(ForeignKey("paper_ink_snapshots.id"))
    status: Mapped[str] = mapped_column(String(32))
    # The PaperAnalysis contract minus ids/timestamps: recognized_lines, steps, summary, ...
    result: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class PaperHintRow(Base):
    """A hint shown on a question's working (E04). Immutable; the level ladder is counted."""

    __tablename__ = "paper_hints"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    session_id: Mapped[str] = mapped_column(ForeignKey("paper_sessions.id"), index=True)
    paper_question_id: Mapped[str] = mapped_column(ForeignKey("paper_questions.id"), index=True)
    analysis_id: Mapped[str] = mapped_column(ForeignKey("paper_analyses.id"), index=True)
    step_index: Mapped[int | None] = mapped_column(Integer)
    level: Mapped[int] = mapped_column(Integer)
    alternative: Mapped[bool] = mapped_column(Boolean, default=False)
    trigger: Mapped[str] = mapped_column(String(16))
    text: Mapped[str] = mapped_column(Text)
    misconception_id: Mapped[str | None] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class PaperHintPrefsRow(Base):
    """Per-session hint preferences (E04): mute or snooze checkpoint hints."""

    __tablename__ = "paper_hint_prefs"

    session_id: Mapped[str] = mapped_column(ForeignKey("paper_sessions.id"), primary_key=True)
    muted: Mapped[bool] = mapped_column(Boolean, default=False)
    snoozed_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PaperMarkingRow(Base):
    """A marked attempt (E06). Immutable; marking again adds a new row."""

    __tablename__ = "paper_markings"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    session_id: Mapped[str] = mapped_column(ForeignKey("paper_sessions.id"), index=True)
    paper_id: Mapped[str] = mapped_column(ForeignKey("papers.id"), index=True)
    student_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    # The PaperMarking contract minus ids/timestamps.
    result: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class PaperAssignmentRow(Base):
    """A teacher assignment of a paper (or a segment of it) to one student (E07)."""

    __tablename__ = "paper_assignments"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    teacher_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    class_id: Mapped[str] = mapped_column(ForeignKey("classes.id"), index=True)
    student_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    paper_id: Mapped[str] = mapped_column(ForeignKey("papers.id"), index=True)
    # Paper question ids of the segment; empty = the whole paper.
    question_ids: Mapped[list[str]] = mapped_column(JSON, default=list)
    mode: Mapped[str] = mapped_column(String(16), default="guided")
    settings: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    note: Mapped[str | None] = mapped_column(Text)
    due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Set when the student opens it; the status follows that attempt.
    session_id: Mapped[str | None] = mapped_column(
        ForeignKey("paper_sessions.id"), index=True, unique=True
    )
    # Revision assignments (P15) the teacher set from the review.
    remediation_ids: Mapped[list[str]] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

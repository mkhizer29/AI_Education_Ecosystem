"""Lesson recordings, transcript segments and generated analyses (P07–P10 fill these in)."""

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin


class RecordingRow(TimestampMixin, Base):
    __tablename__ = "recordings"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    teacher_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    class_id: Mapped[str] = mapped_column(ForeignKey("classes.id"), index=True)
    topic_id: Mapped[str | None] = mapped_column(ForeignKey("topics.id"), index=True)
    title: Mapped[str] = mapped_column(String(300))
    original_filename: Mapped[str] = mapped_column(String(300))
    content_type: Mapped[str] = mapped_column(String(100))
    size_bytes: Mapped[int] = mapped_column(Integer)
    duration_ms: Mapped[int | None] = mapped_column(Integer)
    # Path relative to FILE_STORAGE_DIR. Never expose it to clients directly.
    storage_path: Mapped[str] = mapped_column(String(500))
    status: Mapped[str] = mapped_column(String(16), default="uploaded", index=True)
    error_code: Mapped[str | None] = mapped_column(String(50))
    error_message: Mapped[str | None] = mapped_column(Text)
    transcript_language: Mapped[str | None] = mapped_column(String(20))
    # Generated artefacts stored as contract-shaped JSON (LessonSummary / TeachingFeedback).
    summary: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    feedback: Mapped[dict[str, Any] | None] = mapped_column(JSON)


class TranscriptSegmentRow(Base):
    __tablename__ = "transcript_segments"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    recording_id: Mapped[str] = mapped_column(ForeignKey("recordings.id"), index=True)
    index: Mapped[int] = mapped_column(Integer)
    start_ms: Mapped[int] = mapped_column(Integer)
    end_ms: Mapped[int] = mapped_column(Integer)
    speaker: Mapped[str | None] = mapped_column(String(100))
    text: Mapped[str] = mapped_column(Text)


# --- Additive (P08 bilingual views). New tables only: existing tables are unchanged, and
# create_all() adds these to an existing database without a reset.


class TranscriptSegmentQualityRow(Base):
    """Speech-to-text confidence signals for a segment, as reported by the provider."""

    __tablename__ = "transcript_segment_quality"

    segment_id: Mapped[str] = mapped_column(ForeignKey("transcript_segments.id"), primary_key=True)
    avg_logprob: Mapped[float | None] = mapped_column(Float)
    no_speech_prob: Mapped[float | None] = mapped_column(Float)
    compression_ratio: Mapped[float | None] = mapped_column(Float)


class TranscriptViewRow(TimestampMixin, Base):
    """Generation state of one display mode ('mixed' / 'english') of a recording's transcript."""

    __tablename__ = "transcript_views"

    recording_id: Mapped[str] = mapped_column(ForeignKey("recordings.id"), primary_key=True)
    mode: Mapped[str] = mapped_column(String(16), primary_key=True)
    status: Mapped[str] = mapped_column(String(16), default="generating")
    model: Mapped[str | None] = mapped_column(String(100))
    error_code: Mapped[str | None] = mapped_column(String(50))
    error_message: Mapped[str | None] = mapped_column(Text)
    generated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class TranscriptViewSegmentRow(Base):
    """Display text for one original segment in one mode. The original segment is never changed."""

    __tablename__ = "transcript_view_segments"

    segment_id: Mapped[str] = mapped_column(ForeignKey("transcript_segments.id"), primary_key=True)
    mode: Mapped[str] = mapped_column(String(16), primary_key=True)
    recording_id: Mapped[str] = mapped_column(ForeignKey("recordings.id"), index=True)
    text: Mapped[str] = mapped_column(Text)
    transformation: Mapped[str] = mapped_column(String(16))  # none | transliterated | translated
    uncertain: Mapped[bool] = mapped_column(Boolean, default=False)

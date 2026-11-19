"""Recording processing orchestration (P08). Owner: Khizer.

uploaded ──► transcribing ──► summarizing ──► ready
                 │                 │
                 └──────► failed ◄─┘        (retry: POST .../process again)

- `start_processing` runs inside the request: validates, checks providers and FFmpeg, then moves
  the row to `transcribing` (or straight to `summarizing` when a failed run already has a complete
  transcript) with a single conditional UPDATE, so two concurrent requests cannot both start a job.
- `run_processing` runs afterwards as a FastAPI background task, in-process. It opens its own DB
  sessions (never the request's), persists every status change, and always ends in `ready` or
  `failed` with a recoverable error code/message (no secrets, no stack traces).
- Background work is not durable: if the server stops mid-job, `recover_interrupted` (called on
  startup) marks such rows `failed` with an `*_interrupted` code so they can be retried.
- The uploaded original is only ever read. `ready` is set only after the transcript and the
  validated summary are both stored.
"""

import logging
from collections.abc import Callable

from sqlalchemy import update
from sqlalchemy.orm import Session

from app.contracts.teacher import LessonSummary, Recording, Transcript
from app.core.config import Settings
from app.core.errors import AppError
from app.db.base import utcnow
from app.db.models import RecordingRow
from app.domains.teacher import (
    media,
    recording_service,
    summary_service,
    transcript_view_service,
    transcription_service,
)
from app.domains.teacher.providers import ProcessingProviders, ProviderError

logger = logging.getLogger("app.teacher.processing")

ACTIVE_STATUSES = ("transcribing", "summarizing")
STARTABLE_STATUSES = ("uploaded", "failed")


def _conflict(message: str, row: RecordingRow, reason: str) -> AppError:
    return AppError(409, "conflict", message, {"status": row.status, "reason": reason})


def _can_reuse_transcript(db: Session, row: RecordingRow) -> bool:
    """A failed run that got past transcription keeps its transcript; only summarise again."""
    return (
        row.status == "failed"
        and (row.error_code or "").startswith("summarization")
        and transcription_service.has_transcript(db, row.id)
    )


def start_processing(
    db: Session, settings: Settings, providers: ProcessingProviders, recording_id: str
) -> tuple[Recording, bool]:
    """Validate and claim the recording. Returns (updated recording, reuse_transcript)."""
    row = recording_service.get_recording_row(db, recording_id)
    if row.status in ACTIVE_STATUSES:
        raise _conflict("This recording is already being processed.", row, "already_processing")
    if row.status == "ready":
        raise _conflict("This recording has already been processed.", row, "already_ready")

    source = recording_service.recording_file_path(settings, row)
    if not source.is_file():
        raise _conflict(
            "The stored file for this recording is missing, so it cannot be processed. "
            "Upload the recording again.",
            row,
            "file_missing",
        )

    reuse = _can_reuse_transcript(db, row)
    if not reuse:
        providers.check_speech_to_text()
        if media.find_ffmpeg(settings) is None:
            raise AppError(
                503,
                "service_unavailable",
                "FFmpeg is not available on the server, so audio cannot be prepared. Install "
                "FFmpeg (see docs/teacher-processing.md) and retry.",
                {"dependency": "ffmpeg"},
            )
    providers.check_llm()

    next_status = "summarizing" if reuse else "transcribing"
    claimed = db.execute(
        update(RecordingRow)
        .where(RecordingRow.id == recording_id, RecordingRow.status.in_(STARTABLE_STATUSES))
        .values(status=next_status, error_code=None, error_message=None, updated_at=utcnow())
    ).rowcount
    db.commit()
    if claimed != 1:  # another request claimed it between our read and update
        db.refresh(row)
        raise _conflict("This recording is already being processed.", row, "already_processing")
    db.refresh(row)
    return recording_service.to_contract(row), reuse


def _set_status(db: Session, recording_id: str, status: str, **values) -> RecordingRow:
    row = recording_service.get_recording_row(db, recording_id)
    row.status = status
    for key, value in values.items():
        setattr(row, key, value)
    row.updated_at = utcnow()
    return row


def _fail(session_factory: Callable[[], Session], recording_id: str, code: str, message: str):
    logger.warning("Processing %s failed: %s", recording_id, code)
    with session_factory() as db:
        _set_status(db, recording_id, "failed", error_code=code, error_message=message)
        db.commit()


def run_processing(
    session_factory: Callable[[], Session],
    settings: Settings,
    providers: ProcessingProviders,
    recording_id: str,
    reuse_transcript: bool,
) -> None:
    """Background job. Never raises: every outcome is persisted on the recording."""
    stage = "summarization" if reuse_transcript else "transcription"
    try:
        if not reuse_transcript:
            with session_factory() as db:
                row = recording_service.get_recording_row(db, recording_id)
                source = recording_service.recording_file_path(settings, row)
            if not source.is_file():
                return _fail(
                    session_factory,
                    recording_id,
                    "file_missing",
                    "The stored file for this recording is missing.",
                )
            output = transcription_service.transcribe_file(
                settings, providers.speech_to_text(), source, recording_id=recording_id
            )
            if not output.segments:
                return _fail(
                    session_factory,
                    recording_id,
                    "no_speech_detected",
                    "No speech was detected in this recording, so there is nothing to transcribe "
                    "or summarise.",
                )
            with session_factory() as db:
                # A new transcript invalidates P10 feedback that cites the old segments.
                row = _set_status(db, recording_id, "summarizing", feedback=None)
                transcription_service.replace_segments(db, row, output)
                db.commit()  # transcript and status change land together

        stage = "summarization"
        with session_factory() as db:
            row = recording_service.get_recording_row(db, recording_id)
            segments = transcription_service.load_segments(db, recording_id)
            summary = summary_service.summarise_recording(db, providers.llm(), row, segments)
            _set_status(
                db,
                recording_id,
                "ready",
                summary=summary.model_dump(mode="json"),
                error_code=None,
                error_message=None,
            )
            db.commit()
        logger.info("Processed %s: %d segments", recording_id, len(segments))
    except media.MediaError as exc:
        _fail(session_factory, recording_id, exc.code, exc.message)
    except ProviderError as exc:
        suffix = "rate_limited" if exc.kind == "rate_limited" else "failed"
        _fail(session_factory, recording_id, f"{stage}_{suffix}", exc.message)
    except summary_service.SummaryError as exc:
        _fail(session_factory, recording_id, "summarization_failed", exc.message)
    except AppError as exc:  # e.g. provider became unconfigured
        _fail(session_factory, recording_id, f"{stage}_failed", exc.message)
    except Exception:
        logger.exception("Unexpected error while processing %s", recording_id)
        _fail(
            session_factory,
            recording_id,
            f"{stage}_failed",
            f"An unexpected error occurred during {stage}. Retry processing.",
        )


def recover_interrupted(session_factory: Callable[[], Session]) -> int:
    """Mark jobs left `transcribing`/`summarizing` by a previous server process as failed."""
    recovered = 0
    with session_factory() as db:
        for status, stage in (("transcribing", "transcription"), ("summarizing", "summarization")):
            recovered += db.execute(
                update(RecordingRow)
                .where(RecordingRow.status == status)
                .values(
                    status="failed",
                    error_code=f"{stage}_interrupted",
                    error_message="Processing was interrupted because the server restarted. "
                    "Retry processing.",
                    updated_at=utcnow(),
                )
            ).rowcount
        db.commit()
        views = transcript_view_service.recover_interrupted(db)
    if recovered or views:
        logger.warning(
            "Marked %d recording job(s) and %d view job(s) interrupted", recovered, views
        )
    return recovered


# --- Reads -----------------------------------------------------------------------------------


def _not_available(row: RecordingRow, what: str) -> AppError:
    if row.status == "uploaded":
        message = f"No {what} yet: this recording has not been processed."
    elif row.status in ACTIVE_STATUSES:
        message = f"The {what} is not ready yet: the recording is {row.status}."
    else:
        message = f"No {what} is available because processing failed. Retry processing."
    return AppError(409, "conflict", message, {"status": row.status, "reason": "not_ready"})


def get_transcript(db: Session, recording_id: str) -> Transcript:
    row = recording_service.get_recording_row(db, recording_id)
    segments = transcription_service.load_segments(db, recording_id)
    if not segments:
        raise _not_available(row, "transcript")
    return transcription_service.to_contract(row, segments)


def get_summary(db: Session, recording_id: str) -> LessonSummary:
    row = recording_service.get_recording_row(db, recording_id)
    if row.status != "ready" or not row.summary:
        raise _not_available(row, "summary")
    return LessonSummary.model_validate(row.summary)

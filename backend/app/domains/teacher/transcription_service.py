"""Transcription of a stored recording into persisted, timestamped segments (P08). Owner: Khizer.

Timestamps are real: the provider returns segment start/end times relative to each audio chunk,
and each chunk's start offset is measured exactly from the PCM sample count. Absolute time =
chunk start + provider segment time, stored as integer milliseconds. Precision is *segment level*
(Whisper segments are usually a sentence or clause); no word-level timing is claimed. Speakers are
not identified, so `speaker` is always null.
"""

import logging
import tempfile
from dataclasses import dataclass
from pathlib import Path

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.contracts.teacher import Transcript, TranscriptSegment
from app.core.config import Settings
from app.db.models import RecordingRow, TranscriptSegmentRow
from app.domains.teacher import media
from app.domains.teacher.providers import RawSegment, SpeechToText
from app.domains.teacher.recording_service import as_utc

logger = logging.getLogger("app.teacher.transcription")

# Whisper's reference "silence" rule (no_speech_threshold=0.6, logprob_threshold=-1.0): a segment
# that is probably not speech AND has low confidence is a hallucination on silence/noise.
NO_SPEECH_THRESHOLD = 0.6
LOW_CONFIDENCE_LOGPROB = -1.0


@dataclass(frozen=True)
class TimedText:
    start_ms: int
    end_ms: int
    text: str


@dataclass(frozen=True)
class TranscriptionOutput:
    segments: list[TimedText]
    language: str | None
    duration_ms: int


def segment_id(recording_id: str, index: int) -> str:
    """Stable, unique ID, e.g. `seg_rec_0123456789abcdef_0007` (matches the `seg_` pattern)."""
    return f"seg_{recording_id}_{index:04d}"


def _is_silence(seg: RawSegment) -> bool:
    return (
        seg.no_speech_prob is not None
        and seg.avg_logprob is not None
        and seg.no_speech_prob > NO_SPEECH_THRESHOLD
        and seg.avg_logprob < LOW_CONFIDENCE_LOGPROB
    )


def to_absolute(raw: list[RawSegment], chunk: media.Chunk) -> list[TimedText]:
    """Offset chunk-relative provider times by the chunk's measured start; clamp to the chunk."""
    result: list[TimedText] = []
    previous_start = chunk.start_ms
    for seg in sorted(raw, key=lambda s: (s.start, s.end)):
        text = " ".join(seg.text.split())
        if not text or _is_silence(seg):
            continue
        start = chunk.start_ms + round(max(0.0, seg.start) * 1000)
        end = chunk.start_ms + round(max(0.0, seg.end) * 1000)
        start = min(max(start, previous_start), chunk.end_ms)
        end = min(max(end, start), chunk.end_ms)
        result.append(TimedText(start, end, text))
        previous_start = start
    return result


def transcribe_file(
    settings: Settings, stt: SpeechToText, source: Path, *, recording_id: str
) -> TranscriptionOutput:
    """Prepare audio in a temp dir, transcribe chunk by chunk, return ordered absolute segments."""
    ffmpeg = media.require_ffmpeg(settings)
    language_hint = settings.stt_language.strip() or None
    with tempfile.TemporaryDirectory(prefix=f"{recording_id}_") as tmp:
        workdir = Path(tmp)
        audio = media.prepare_audio(ffmpeg, source, workdir)
        chunks = media.plan_chunks(audio, media.max_chunk_seconds(settings))
        logger.info(
            "Transcribing %s: %d ms in %d chunk(s)", recording_id, audio.duration_ms, len(chunks)
        )
        segments: list[TimedText] = []
        language: str | None = None
        for chunk in chunks:
            path = media.encode_chunk(ffmpeg, audio, chunk, workdir)
            result = stt.transcribe(
                path, duration_seconds=chunk.duration_seconds, language=language_hint
            )
            language = language or result.language
            segments.extend(to_absolute(result.segments, chunk))
            path.unlink(missing_ok=True)  # keep temp usage to ~one chunk at a time
    return TranscriptionOutput(segments=segments, language=language, duration_ms=audio.duration_ms)


def replace_segments(db: Session, row: RecordingRow, output: TranscriptionOutput) -> None:
    """Replace the recording's transcript in the caller's transaction (caller commits)."""
    db.execute(delete(TranscriptSegmentRow).where(TranscriptSegmentRow.recording_id == row.id))
    for index, seg in enumerate(output.segments):
        db.add(
            TranscriptSegmentRow(
                id=segment_id(row.id, index),
                recording_id=row.id,
                index=index,
                start_ms=seg.start_ms,
                end_ms=seg.end_ms,
                speaker=None,
                text=seg.text,
            )
        )
    row.transcript_language = output.language[:20] if output.language else None
    row.duration_ms = output.duration_ms


def load_segments(db: Session, recording_id: str) -> list[TranscriptSegmentRow]:
    query = (
        select(TranscriptSegmentRow)
        .where(TranscriptSegmentRow.recording_id == recording_id)
        .order_by(TranscriptSegmentRow.index)
    )
    return list(db.scalars(query))


def has_transcript(db: Session, recording_id: str) -> bool:
    query = select(TranscriptSegmentRow.id).where(TranscriptSegmentRow.recording_id == recording_id)
    return db.scalars(query.limit(1)).first() is not None


def to_contract(row: RecordingRow, segments: list[TranscriptSegmentRow]) -> Transcript:
    return Transcript(
        recording_id=row.id,
        language=row.transcript_language,
        segments=[
            TranscriptSegment(
                segment_id=s.id,
                recording_id=s.recording_id,
                index=s.index,
                start_ms=s.start_ms,
                end_ms=s.end_ms,
                speaker=s.speaker,
                text=s.text,
            )
            for s in segments
        ],
        # No dedicated column: the recording's last processing update (approximate).
        created_at=as_utc(row.updated_at),
    )

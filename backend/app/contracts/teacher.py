"""Teacher virtual TA contracts: recordings, transcripts, summaries, Q&A and teaching feedback.

Owner: Khizer (P06–P10).
"""

from typing import Literal

from pydantic import Field

from app.contracts.common import (
    ClassId,
    ConceptId,
    ContractModel,
    ErrorInfo,
    ObjectiveId,
    ObservationId,
    RecordingId,
    SegmentId,
    TeacherId,
    TopicId,
    UtcDateTime,
)

RecordingStatus = Literal["uploaded", "transcribing", "summarizing", "ready", "failed"]
"""uploaded → transcribing → summarizing → ready. Any step may go to `failed` (file is kept)."""


class Recording(ContractModel):
    recording_id: RecordingId
    teacher_id: TeacherId
    class_id: ClassId
    topic_id: TopicId | None = Field(
        default=None,
        description="Curriculum topic of the lesson; links teaching evidence to student evidence.",
    )
    title: str
    original_filename: str
    content_type: str
    size_bytes: int = Field(ge=0)
    duration_ms: int | None = Field(default=None, ge=0)
    status: RecordingStatus
    error: ErrorInfo | None = None
    created_at: UtcDateTime
    updated_at: UtcDateTime


class RecordingList(ContractModel):
    recordings: list[Recording]


class TranscriptSegment(ContractModel):
    segment_id: SegmentId
    recording_id: RecordingId
    index: int = Field(ge=0)
    start_ms: int = Field(ge=0)
    end_ms: int = Field(ge=0)
    speaker: str | None = None
    text: str


class Transcript(ContractModel):
    recording_id: RecordingId
    language: str | None = None
    segments: list[TranscriptSegment]
    created_at: UtcDateTime


TranscriptViewMode = Literal["original", "mixed", "english"]
"""original = exactly as transcribed; mixed = English + Roman Urdu; english = English only."""

TranscriptViewStatus = Literal["not_generated", "generating", "ready", "failed"]


class TranscriptViewSegment(ContractModel):
    """One transcript line in a display mode, aligned to the original segment (same ID/times)."""

    segment_id: SegmentId
    index: int = Field(ge=0)
    start_ms: int = Field(ge=0)
    end_ms: int = Field(ge=0)
    text: str = Field(description="Display text for this mode.")
    original_text: str = Field(
        description="Verbatim speech-to-text output: the source of truth and the only text that "
        "may be quoted as something said in the lesson."
    )
    transformation: Literal["none", "transliterated", "translated"] = Field(
        description="How 'text' relates to 'original_text'. Transformed text is derived by "
        "an LLM and is never a verbatim quote."
    )
    uncertain: bool = Field(
        description="Low speech-recognition confidence or unclear meaning: check the audio."
    )


class TranscriptView(ContractModel):
    """A display version of a transcript (P08 bilingual views); Transcript itself is unchanged."""

    recording_id: RecordingId
    mode: TranscriptViewMode
    status: TranscriptViewStatus
    error: ErrorInfo | None = None
    model: str | None = Field(
        default=None, description="LLM used for the conversion, or null if none was needed."
    )
    segments: list[TranscriptViewSegment] = Field(description="Empty unless status is 'ready'.")
    generated_at: UtcDateTime | None = None


class EvidenceRef(ContractModel):
    """Pointer to supporting evidence in a recording. Every teacher-facing claim cites these."""

    recording_id: RecordingId
    segment_id: SegmentId | None = None
    start_ms: int = Field(ge=0)
    end_ms: int = Field(ge=0)
    quote: str | None = Field(default=None, description="Short verbatim excerpt.")


class CoveredTopic(ContractModel):
    label: str
    concept_id: ConceptId | None = None
    objective_id: ObjectiveId | None = None
    evidence: list[EvidenceRef]


class LessonSummary(ContractModel):
    recording_id: RecordingId
    summary: str
    key_points: list[str]
    topics_covered: list[CoveredTopic]
    created_at: UtcDateTime


class TeacherQuestionRequest(ContractModel):
    teacher_id: TeacherId
    question: str = Field(min_length=1, max_length=2000)


class TeacherAnswer(ContractModel):
    recording_id: RecordingId
    question: str
    answer: str
    answerable: bool = Field(description="False when the recording does not contain the answer.")
    evidence: list[EvidenceRef]
    created_at: UtcDateTime


class TeachingObservation(ContractModel):
    observation_id: ObservationId
    kind: Literal["observation", "suggestion"] = Field(
        description="'observation' = evidenced fact; 'suggestion' = tentative recommendation."
    )
    category: Literal["coverage", "examples", "understanding_checks", "pacing", "clarity", "other"]
    text: str
    objective_id: ObjectiveId | None = None
    evidence: list[EvidenceRef]


class TeachingFeedback(ContractModel):
    """No numeric or subjective teacher-quality score is ever included (P10, T04)."""

    recording_id: RecordingId
    observations: list[TeachingObservation]
    disclaimer: str
    created_at: UtcDateTime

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

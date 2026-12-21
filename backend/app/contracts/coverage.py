"""Lesson coverage contracts (T03, FYP-46): planned objectives compared with a recorded lesson.

Owner: Khizer. Consumer: C02 (FYP-53), through `objective_id`, `concept_id` and evidence refs.
No contract here scores or rates teaching.
"""

from typing import Literal

from pydantic import Field

from app.contracts.common import (
    ConceptId,
    ContractModel,
    ErrorInfo,
    ObjectiveId,
    QuestionId,
    RecordingId,
    TeacherId,
    UtcDateTime,
)
from app.contracts.teacher import EvidenceRef

MAX_PLANNED_OBJECTIVES = 12

PlanSource = Literal["teacher", "topic", "none"]
"""teacher = saved by the teacher; topic = the objectives of the recording's curriculum topic;
none = no plan and no topic."""

CoverageStatus = Literal["not_generated", "generating", "ready", "failed"]

ObjectiveStatus = Literal[
    "covered", "practice_not_found", "mentioned", "possible_gap", "insufficient_evidence"
]
"""covered = taught, with an example or exercise; practice_not_found = taught, but no example or
exercise was found; mentioned = its words were said, but no teaching moment was found;
possible_gap = nothing found in a transcript clear enough to expect it;
insufficient_evidence = nothing found, but the transcript can't show whether it was taught."""

TranscriptLimit = Literal[
    "little_speech",
    "unclear_speech",
    "long_gaps",
    "untranslated_speech",
    "no_moments_found",
    "different_subject",
]
"""Why a transcript can't be used to suspect that something is missing."""

LessonEventKind = Literal["concept", "example", "exercise"]


class PlannedObjective(ContractModel):
    key: str = Field(
        pattern=r"^O\d{1,2}$", description="Position in the plan (O1, O2, ...); used by events."
    )
    objective_id: ObjectiveId | None = Field(
        default=None, description="Null for an objective the teacher wrote."
    )
    text: str


class RecordingLessonPlan(ContractModel):
    recording_id: RecordingId
    source: PlanSource
    objectives: list[PlannedObjective]
    updated_at: UtcDateTime | None = None


class PlanObjectiveInput(ContractModel):
    """Either a curriculum objective or the teacher's own words, not both."""

    objective_id: ObjectiveId | None = None
    text: str | None = Field(default=None, min_length=1, max_length=300)


class UpdateLessonPlanRequest(ContractModel):
    """Replaces the plan. An empty list goes back to the topic's objectives."""

    teacher_id: TeacherId
    objectives: list[PlanObjectiveInput] = Field(max_length=MAX_PLANNED_OBJECTIVES)


class LessonEvent(ContractModel):
    """A moment in the lesson. Always has clear transcript evidence."""

    event_id: str = Field(pattern=r"^E\d{1,3}$")
    kind: LessonEventKind
    label: str
    objective_keys: list[str] = Field(description="Planned objectives this moment belongs to.")
    concept_id: ConceptId | None = None
    evidence: list[EvidenceRef]


class ObjectiveCoverage(ContractModel):
    key: str
    objective_id: ObjectiveId | None = None
    text: str
    status: ObjectiveStatus
    explanation: str = Field(description="Why it has this status, in plain words.")
    event_ids: list[str]
    evidence: list[EvidenceRef] = Field(description="Where it was taught, practised or mentioned.")
    unclear_evidence: list[EvidenceRef] = Field(
        description="Hard-to-hear lines that may be about it. Not counted as evidence."
    )
    question_ids: list[QuestionId] = Field(
        description="Curriculum practice questions for this objective (may be empty)."
    )


class TranscriptReliability(ContractModel):
    """Whether the transcript is good enough to suspect that something is missing."""

    reliable: bool
    limits: list[TranscriptLimit]
    line_count: int = Field(ge=0)
    unclear_line_count: int = Field(ge=0)
    longest_gap_ms: int = Field(ge=0)


class LessonCoverageReport(ContractModel):
    objectives: list[ObjectiveCoverage]
    events: list[LessonEvent]
    transcript: TranscriptReliability
    disclaimer: str
    generated_at: UtcDateTime


class LessonCoverage(ContractModel):
    recording_id: RecordingId
    status: CoverageStatus
    error: ErrorInfo | None = None
    plan: RecordingLessonPlan = Field(description="The current plan (a ready report may be older).")
    stale: bool = Field(
        description="True when the plan or the translated transcript changed since the report."
    )
    report: LessonCoverageReport | None = None

"""Shared learning-intelligence contracts: attempt history, evidence, class insights, assignments.

Owner: Kabeer (P15). Consumers: Khizer (P06, P10 teacher views), Aiman (student assignment entry).
"""

from typing import Literal

from pydantic import Field

from app.contracts.common import (
    AssignmentId,
    AttemptId,
    ClassId,
    ConceptId,
    Confidence,
    ContractModel,
    LessonId,
    MisconceptionId,
    QuestionId,
    StepId,
    StudentId,
    TeacherId,
    TopicId,
    UserSummary,
    UtcDateTime,
)


class AttemptSummary(ContractModel):
    attempt_id: AttemptId
    question_id: QuestionId
    topic_id: TopicId
    assignment_id: AssignmentId | None = None
    status: Literal["in_progress", "completed", "abandoned"]
    steps_submitted: int = Field(ge=0)
    incorrect_steps: int = Field(ge=0)
    hints_used: int = Field(ge=0)
    max_hint_level_used: int = Field(ge=0, le=3)
    misconception_ids: list[MisconceptionId]
    started_at: UtcDateTime
    completed_at: UtcDateTime | None = None


class StudentAttemptHistory(ContractModel):
    student_id: StudentId
    topic_id: TopicId | None = None
    attempts: list[AttemptSummary]


class StepEvidence(ContractModel):
    attempt_id: AttemptId
    step_id: StepId
    expression: str


class MisconceptionEvidence(ContractModel):
    misconception_id: MisconceptionId
    label: str
    concept_id: ConceptId | None = None
    occurrences: int = Field(ge=1, description="Practice steps plus adaptive-tutor answers.")
    tutor_occurrences: int = Field(
        default_factory=lambda: 0,
        ge=0,
        description="How many of `occurrences` came from adaptive-tutor answers.",
    )
    last_seen_at: UtcDateTime
    examples: list[StepEvidence] = Field(description="Practice steps only (may be empty).")


class MasteryEstimate(ContractModel):
    """Null until the student has answered adaptive-tutor questions on the topic; then a Bayesian
    knowledge-tracing estimate (`method: "bkt_tutor"`) averaged over the topic's tutor units."""

    value: Confidence
    method: str
    evidence_count: int = Field(ge=0)


class StudentTopicEvidence(ContractModel):
    student_id: StudentId
    topic_id: TopicId
    attempts_count: int = Field(ge=0)
    correct_steps: int = Field(ge=0)
    incorrect_steps: int = Field(ge=0)
    hints_used: int = Field(ge=0)
    misconceptions: list[MisconceptionEvidence]
    mastery: MasteryEstimate | None = None
    generated_at: UtcDateTime


class ClassRoster(ContractModel):
    class_id: ClassId
    teacher_id: TeacherId
    name: str
    students: list[UserSummary]


class ClassMisconceptionSummary(ContractModel):
    misconception_id: MisconceptionId
    label: str
    concept_id: ConceptId | None = None
    affected_student_ids: list[StudentId]
    occurrences: int = Field(ge=1, description="Practice steps plus adaptive-tutor answers.")
    tutor_occurrences: int = Field(default_factory=lambda: 0, ge=0)
    example: StepEvidence | None = None


class ClassTopicInsights(ContractModel):
    class_id: ClassId
    topic_id: TopicId
    student_count: int = Field(ge=0)
    students_with_attempts: int = Field(ge=0)
    students_with_tutor_activity: int = Field(default_factory=lambda: 0, ge=0)
    misconceptions: list[ClassMisconceptionSummary]
    generated_at: UtcDateTime


# --- Revision assignments ---
class AssignmentTarget(ContractModel):
    """What the student opens: practice questions (P05) or an AI revision lesson (P02)."""

    type: Literal["practice", "lesson"]
    question_ids: list[QuestionId] = Field(default_factory=list)
    lesson_id: LessonId | None = None


AssignmentStatus = Literal["assigned", "in_progress", "completed"]


class CreateRevisionAssignmentRequest(ContractModel):
    teacher_id: TeacherId
    class_id: ClassId
    student_ids: list[StudentId] = Field(min_length=1)
    topic_id: TopicId
    target: AssignmentTarget
    focus_misconception_id: MisconceptionId | None = None
    note: str | None = Field(default=None, max_length=1000)


class RevisionAssignment(ContractModel):
    """One assignment per student (a class-wide request creates one row per student)."""

    assignment_id: AssignmentId
    teacher_id: TeacherId
    class_id: ClassId
    student_id: StudentId
    topic_id: TopicId
    target: AssignmentTarget
    focus_misconception_id: MisconceptionId | None = None
    note: str | None = None
    status: AssignmentStatus
    created_at: UtcDateTime
    updated_at: UtcDateTime


class RevisionAssignmentList(ContractModel):
    assignments: list[RevisionAssignment]


class UpdateAssignmentStatusRequest(ContractModel):
    status: AssignmentStatus


# --- Development identities (prototype has no login; see S01) ---
class DemoIdentities(ContractModel):
    teachers: list[UserSummary]
    students: list[UserSummary]
    classes: list[ClassRoster]

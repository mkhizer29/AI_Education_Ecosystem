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
    DecisionId,
    LessonId,
    MisconceptionId,
    QuestionId,
    SessionId,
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
    occurrences: int = Field(ge=1)
    last_seen_at: UtcDateTime
    examples: list[StepEvidence]


class MasteryEstimate(ContractModel):
    """Topic-level summary of A04 knowledge tracing (mean over the topic's assessed concepts).
    Null until the student has evidence on the topic."""

    value: Confidence
    method: str
    evidence_count: int = Field(ge=0)


# --- Mastery and diagnostics (A04) ---
MasteryStatus = Literal["not_assessed", "uncertain", "needs_support", "developing", "mastered"]
"""
* not_assessed  – no evidence yet.
* uncertain     – fewer than `min_evidence` observations: show as unknown, whatever p_known says.
* needs_support – p_known < 0.4.  * developing – in between.  * mastered – p_known >= 0.95.
"""


class BktParameters(ContractModel):
    p_init: Confidence = Field(description="P(known) before any evidence (the baseline prior).")
    p_transit: Confidence = Field(description="P(learning) after each opportunity.")
    p_slip: Confidence = Field(description="P(wrong although known).")
    p_guess: Confidence = Field(description="P(right although not known).")


class MasteryEvent(ContractModel):
    """One observation and how it moved the estimate (provenance)."""

    attempt_id: AttemptId
    step_ids: list[StepId] = Field(description="Steps behind a misconception observation.")
    outcome: Literal["correct", "incorrect"]
    reason: Literal["solved", "solved_with_explicit_hint", "not_solved", "misconception"]
    misconception_id: MisconceptionId | None = None
    p_before: Confidence
    p_after: Confidence
    observed_at: UtcDateTime


class ConceptMastery(ContractModel):
    concept_id: ConceptId
    topic_id: TopicId
    name: str
    is_prerequisite: bool = Field(description="From a prerequisite topic, not the requested one.")
    prerequisite_concept_ids: list[ConceptId]
    p_known: Confidence
    status: MasteryStatus
    evidence_count: int = Field(ge=0)
    correct_count: int = Field(ge=0)
    last_evidence_at: UtcDateTime | None = None
    events: list[MasteryEvent] = Field(description="Oldest first.")


class StudentTopicMastery(ContractModel):
    student_id: StudentId
    topic_id: TopicId
    model_version: str
    parameters: BktParameters
    min_evidence: int = Field(ge=1)
    concepts: list[ConceptMastery] = Field(
        description="The topic's concepts, then their prerequisites (transitively)."
    )
    overall: MasteryEstimate | None = None
    generated_at: UtcDateTime


class DiagnosticItem(ContractModel):
    question_id: QuestionId
    topic_id: TopicId
    title: str
    difficulty: Literal["easy", "medium", "hard"]
    concept_ids: list[ConceptId] = Field(description="Unassessed concepts this question covers.")


class DiagnosticPlan(ContractModel):
    """Questions to answer (as normal practice attempts) to establish a concept-level baseline.
    Prerequisite topics come first. Empty `items` means every concept already has enough
    evidence."""

    student_id: StudentId
    topic_id: TopicId
    target_concept_ids: list[ConceptId] = Field(
        description="Concepts that are not_assessed or uncertain."
    )
    items: list[DiagnosticItem]
    uncovered_concept_ids: list[ConceptId] = Field(
        description="Targets no available question covers (content gap)."
    )
    generated_at: UtcDateTime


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
    occurrences: int = Field(ge=1)
    example: StepEvidence | None = None


class ClassTopicInsights(ContractModel):
    class_id: ClassId
    topic_id: TopicId
    student_count: int = Field(ge=0)
    students_with_attempts: int = Field(ge=0)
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


# --- Adaptive instructional decisions (A06) ---
InstructionalAction = Literal[
    "explanation",
    "analogy",
    "visual_demonstration",
    "worked_example",
    "understanding_check",
    "prerequisite_lesson",
    "topic_progression",
]
DecisionRule = Literal[
    "prerequisite_gap",
    "check_prerequisite",
    "recurring_misconception",
    "needs_support",
    "assess",
    "consolidate",
    "progress",
]


class NextActionRequest(ContractModel):
    session_id: SessionId | None = Field(
        default=None, description="Instructor session the decision is for, if any (for review)."
    )


class DecisionConceptInput(ContractModel):
    concept_id: ConceptId
    is_prerequisite: bool
    status: MasteryStatus
    p_known: Confidence
    evidence_count: int = Field(ge=0)


class DecisionMisconceptionInput(ContractModel):
    misconception_id: MisconceptionId
    concept_id: ConceptId
    occurrences: int = Field(ge=1)


class DecisionPastAction(ContractModel):
    action: InstructionalAction
    concept_id: ConceptId | None = None


class DecisionInputs(ContractModel):
    """Snapshot of exactly what the policy saw, kept with the decision for review."""

    concepts: list[DecisionConceptInput]
    active_misconceptions: list[DecisionMisconceptionInput]
    recent_actions: list[DecisionPastAction] = Field(description="Most recent first.")


class InstructionalDecision(ContractModel):
    decision_id: DecisionId
    student_id: StudentId
    topic_id: TopicId
    session_id: SessionId | None = None
    action: InstructionalAction
    rule: DecisionRule = Field(description="Which policy rule produced the action.")
    reason: str = Field(description="Human-readable justification, for teachers and evaluation.")
    concept_id: ConceptId | None = None
    misconception_id: MisconceptionId | None = None
    lesson_id: LessonId | None = Field(default=None, description="Lesson to teach from, if any.")
    question_ids: list[QuestionId] = Field(
        default_factory=list, description="Questions for an understanding_check."
    )
    next_topic_id: TopicId | None = Field(
        default=None, description="For topic_progression: the topic to move on to, if any."
    )
    inputs: DecisionInputs
    policy_version: str
    mastery_model_version: str
    created_at: UtcDateTime


class InstructionalDecisionList(ContractModel):
    decisions: list[InstructionalDecision] = Field(description="Most recent first.")

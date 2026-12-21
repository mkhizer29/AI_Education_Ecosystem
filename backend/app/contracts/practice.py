"""Practice engine contracts: attempts, step checking, progressive hints and annotations.

Owners: Kabeer implements the endpoints (P13 check, P14 hints, P15 persistence);
Aiman consumes them from the practice workspace (P05).
"""

from typing import Any, Literal

from pydantic import Field

from app.contracts.common import (
    AnnotationId,
    AssignmentId,
    AttemptId,
    Confidence,
    ContractModel,
    HintId,
    MisconceptionId,
    QuestionId,
    StepId,
    StudentId,
    TopicId,
    UtcDateTime,
)

StepVerdict = Literal["correct", "incorrect", "uncertain", "unsupported"]
"""
* correct      – verified valid (symbolically or by rule).
* incorrect    – verified invalid.
* uncertain    – could not be verified confidently; do not show as wrong.
* unsupported  – input form not handled by the checker (flag for review, P13).
"""

HintLevel = Literal[1, 2, 3]
"""1 = conceptual nudge, 2 = guided question, 3 = explicit next step (never the full solution)."""

MAX_HINT_LEVEL = 3


class StartAttemptRequest(ContractModel):
    student_id: StudentId
    question_id: QuestionId
    assignment_id: AssignmentId | None = None
    mode: Literal["guided", "exam"] = Field(
        default="guided", description="Prototype uses 'guided'. 'exam' (no hints) arrives in E05."
    )


class SubmitStepRequest(ContractModel):
    step_index: int = Field(ge=0, description="0-based position of the step in the working.")
    expression: str = Field(
        min_length=1,
        max_length=500,
        description="The step in `plain` format, e.g. '3*x + 2*y = 12' or 'x = 2'.",
    )
    input_format: Literal["plain"] = "plain"
    latex: str | None = Field(default=None, description="Optional display form; never checked.")


class MisconceptionMatch(ContractModel):
    misconception_id: MisconceptionId
    label: str
    confidence: Confidence


ErrorCategory = Literal[
    "sign_error",
    "inconsistent_operation",
    "partial_scaling",
    "inverse_operation",
    "calculation_error",
    "unclassified",
]
"""
How an incorrect step went wrong (A05):

* sign_error             – a term's sign flipped while combining equations.
* inconsistent_operation – a different operation on each side (subtract left, add right).
* partial_scaling        – only some terms multiplied/divided by the constant.
* inverse_operation      – a term moved across '=' without changing its sign (a prerequisite
                           skill from linear equations in one unknown).
* calculation_error      – the unknowns are right, the arithmetic on the numbers is not.
* unclassified           – wrong, but no pattern fits confidently: deferred, never guessed.
"""


class StepDiagnosis(ContractModel):
    """Traceable explanation of an incorrect step (A05). Absent for steps that are not incorrect."""

    category: ErrorCategory
    rule: str | None = Field(
        description="Rule that matched ('known_mistake' for a seeded example); null if deferred."
    )
    source_expressions: list[str] = Field(
        description="Equations the step was derived from: the question's given equations or the "
        "student's earlier correct steps."
    )
    prerequisite_gap: bool = Field(
        description="The misconception belongs to a prerequisite concept in another topic."
    )
    candidate_misconception_ids: list[MisconceptionId] = Field(
        default_factory=list,
        description="When deferred because several misconceptions fit: the candidates.",
    )
    deferred_reason: str | None = None
    model_version: str


class StepCheckResult(ContractModel):
    attempt_id: AttemptId
    step_id: StepId
    step_index: int = Field(ge=0)
    verdict: StepVerdict
    is_final_answer: bool = Field(description="True when this step completes the question.")
    confidence: Confidence | None = None
    misconception: MisconceptionMatch | None = None
    diagnosis: StepDiagnosis | None = None
    feedback: str | None = Field(
        default=None, description="Short neutral feedback. Must not reveal the answer."
    )
    method: Literal["symbolic", "rule", "llm", "none"]
    checked_at: UtcDateTime


class AttemptStep(ContractModel):
    step_id: StepId
    step_index: int = Field(ge=0)
    expression: str
    input_format: Literal["plain"] = "plain"
    latex: str | None = None
    result: StepCheckResult | None = None
    submitted_at: UtcDateTime


class HintRequest(ContractModel):
    step_id: StepId | None = Field(
        default=None, description="Step the hint is about; null means 'help with the next step'."
    )


class Hint(ContractModel):
    """Returned by the hint endpoint and stored on the attempt (hint state lives server-side)."""

    hint_id: HintId
    attempt_id: AttemptId
    step_id: StepId | None = None
    hint_level: HintLevel
    max_hint_level: Literal[3] = MAX_HINT_LEVEL
    text: str
    misconception_id: MisconceptionId | None = None
    reveals_answer: bool = Field(default=False, description="Must stay false below level 3.")
    created_at: UtcDateTime


class Annotation(ContractModel):
    annotation_id: AnnotationId
    target: Literal["question", "whiteboard"]
    kind: Literal["highlight", "underline", "freehand", "text_note"]
    data: dict[str, Any] = Field(
        description="Renderer-owned payload (coordinates, text range, stroke points, note text)."
    )
    created_at: UtcDateTime


class SaveAnnotationsRequest(ContractModel):
    annotations: list[Annotation]


class Attempt(ContractModel):
    attempt_id: AttemptId
    student_id: StudentId
    question_id: QuestionId
    topic_id: TopicId
    assignment_id: AssignmentId | None = None
    mode: Literal["guided", "exam"]
    status: Literal["in_progress", "completed", "abandoned"]
    steps: list[AttemptStep]
    hints: list[Hint]
    annotations: list[Annotation]
    started_at: UtcDateTime
    updated_at: UtcDateTime
    completed_at: UtcDateTime | None = None

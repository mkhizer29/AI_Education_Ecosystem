"""Curriculum contracts: board → qualification → subject → topic, plus lessons and questions.

Owner: Kabeer (P11 contracts, P12 content). Consumers: everyone.
"""

from typing import Literal

from pydantic import Field

from app.contracts.common import (
    BoardId,
    ConceptId,
    ContractModel,
    LessonId,
    MisconceptionId,
    ObjectiveId,
    QualificationId,
    QuestionId,
    SubjectId,
    TopicId,
)


class Board(ContractModel):
    board_id: BoardId
    name: str
    short_name: str


class Qualification(ContractModel):
    qualification_id: QualificationId
    board_id: BoardId
    name: str


class Subject(ContractModel):
    subject_id: SubjectId
    qualification_id: QualificationId
    name: str
    syllabus_code: str | None = None
    syllabus_version: str | None = Field(
        default=None, description="Syllabus edition, e.g. '2025-2027'. Null until verified."
    )


class TopicSummary(ContractModel):
    topic_id: TopicId
    subject_id: SubjectId
    name: str
    description: str


class LearningObjective(ContractModel):
    objective_id: ObjectiveId
    topic_id: TopicId
    code: str | None = Field(default=None, description="Syllabus reference code, if any.")
    description: str


class Concept(ContractModel):
    """A teachable skill inside a topic. Mistakes and evidence are grouped by concept."""

    concept_id: ConceptId
    topic_id: TopicId
    name: str
    description: str
    prerequisite_concept_ids: list[ConceptId] = Field(
        default_factory=list,
        description="Concepts a student needs first (may be in another topic). Acyclic.",
    )


class Misconception(ContractModel):
    misconception_id: MisconceptionId
    topic_id: TopicId
    concept_id: ConceptId | None = None
    label: str = Field(description="Short teacher-facing label.")
    description: str


class LessonRef(ContractModel):
    lesson_id: LessonId
    title: str


class ReferenceStep(ContractModel):
    index: int = Field(ge=0)
    expression: str = Field(description="Step in the `plain` math input format.")
    latex: str | None = None
    explanation: str


class WorkedExample(ContractModel):
    title: str
    problem: str
    problem_latex: str | None = None
    steps: list[ReferenceStep]


class Lesson(ContractModel):
    lesson_id: LessonId
    topic_id: TopicId
    title: str
    objective_ids: list[ObjectiveId]
    concept_ids: list[ConceptId]
    summary: str
    worked_examples: list[WorkedExample]


class TopicDetail(TopicSummary):
    board: Board
    qualification: Qualification
    subject: Subject
    objectives: list[LearningObjective]
    concepts: list[Concept]
    misconceptions: list[Misconception]
    lessons: list[LessonRef]


# --- Catalog tree (for board/topic pickers) ---
class SubjectNode(Subject):
    topics: list[TopicSummary]


class QualificationNode(Qualification):
    subjects: list[SubjectNode]


class BoardNode(Board):
    qualifications: list[QualificationNode]


class CurriculumCatalog(ContractModel):
    boards: list[BoardNode]


# --- Questions ---
class ContentSource(ContractModel):
    kind: Literal["original", "licensed", "permitted"] = Field(
        description="Never rehost unlicensed past papers (S08)."
    )
    attribution: str
    license: str | None = None


class Question(ContractModel):
    """Student-safe view of a practice question. Never includes the answer or reference steps."""

    question_id: QuestionId
    topic_id: TopicId
    objective_ids: list[ObjectiveId]
    concept_ids: list[ConceptId]
    title: str
    prompt: str
    prompt_latex: str | None = None
    answer_variables: list[str] = Field(description="Unknowns the student solves for.")
    marks: int = Field(ge=1)
    difficulty: Literal["easy", "medium", "hard"]
    source: ContentSource


class QuestionList(ContractModel):
    topic_id: TopicId
    questions: list[Question]


class KnownMistake(ContractModel):
    misconception_id: MisconceptionId
    example_step: str = Field(description="A typical incorrect step, `plain` format.")
    explanation: str


class QuestionReference(ContractModel):
    """Server-side only (checker, hints, seed data). Must not be sent to the student UI."""

    given_equations: list[str] = Field(
        default_factory=list,
        description="The question's equations in `plain` format, e.g. ['2*x + y = 7', "
        "'x - y = 2']. "
        "Starting points for misconception rules (A05). Seed content must set it; empty only "
        "in databases seeded before A05 (rules then use the student's own steps).",
    )
    final_answer: dict[str, str] = Field(description="Variable → value, e.g. {'x': '3'}.")
    reference_steps: list[ReferenceStep]
    known_mistakes: list[KnownMistake]


class QuestionWithReference(Question):
    reference: QuestionReference

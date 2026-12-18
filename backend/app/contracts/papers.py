"""Past-paper studio contracts (E01, FYP-28): exam papers, their question map and student sessions.

Owner: Khizer (M3, E01–E07). A paper is either an uploaded PDF (`pdf`) or a set of original
exam-style questions laid out as pages by the server (`structured`). Students only ever see
`published` papers, and a paper can only be published when its source passes the licensing
gate (S08): original content, or licensed/permitted content with a license and a recorded
permission. Later issues (E03 analysis, E05 exam mode, E06 marking) build on `PaperSession`.
"""

from typing import Literal

from pydantic import Field, model_validator

from app.contracts.common import (
    BoardId,
    ContractModel,
    PaperId,
    PaperQuestionId,
    PaperSessionId,
    QuestionId,
    StudentId,
    SubjectId,
    TeacherId,
    TopicId,
    UtcDateTime,
)

PaperFormat = Literal["pdf", "structured"]
"""`pdf`: pages are the uploaded PDF. `structured`: pages are built from curriculum questions."""

PaperStatus = Literal["draft", "published", "withdrawn"]
"""draft → published (only through the licensing gate) → withdrawn. Students see `published`."""

PaperSourceKind = Literal["original", "licensed", "permitted"]
"""
* original   – written by the team or a teacher; board-aligned, not copied from a board paper.
* licensed   – used under a license (e.g. CC BY 4.0, a school licence); `license` names it.
* permitted  – used with written permission from the rights holder; `permission_reference`
               records where that permission is kept.
Unlicensed board past papers are never published (S08).
"""

MIN_ZOOM = 50
MAX_ZOOM = 300
MAX_ANSWER_CHARS = 5000


class PaperSource(ContractModel):
    kind: PaperSourceKind
    attribution: str = Field(min_length=1, max_length=300, description="Who wrote or owns it.")
    license: str | None = Field(
        default=None, max_length=200, description="License name. Required unless `original`."
    )
    permission_reference: str | None = Field(
        default=None,
        max_length=500,
        description="Where the permission is recorded (e.g. 'Email from the board, 2026-10-02, "
        "kept in docs/permissions/'). Required unless `original`.",
    )


class QuestionRegion(ContractModel):
    """Vertical band of the page that holds the question, as fractions of the page height."""

    top: float = Field(ge=0.0, le=1.0)
    bottom: float = Field(ge=0.0, le=1.0)

    @model_validator(mode="after")
    def _ordered(self) -> "QuestionRegion":
        if self.bottom <= self.top:
            raise ValueError("bottom must be greater than top")
        return self


class PaperQuestion(ContractModel):
    paper_question_id: PaperQuestionId
    number: str = Field(max_length=20, description="As printed on the paper, e.g. '3' or '2(b)'.")
    page: int = Field(ge=1, description="1-based page the question starts on.")
    marks: int = Field(ge=1)
    question_id: QuestionId | None = Field(
        default=None, description="Linked curriculum question (enables checking in E03/E06)."
    )
    topic_id: TopicId | None = None
    prompt: str | None = Field(
        default=None, description="Question text. Always set for `structured` papers."
    )
    prompt_latex: str | None = None
    region: QuestionRegion | None = Field(
        default=None, description="Where the question sits on its page, for highlighting."
    )


class PaperProgress(ContractModel):
    """A student's saved progress on one paper (shown on the paper list)."""

    session_id: PaperSessionId
    current_page: int
    answered_count: int
    updated_at: UtcDateTime


class PaperSummary(ContractModel):
    paper_id: PaperId
    title: str
    series: str = Field(description="Set or session label, e.g. 'Practice set A'.")
    board_id: BoardId
    subject_id: SubjectId
    topic_ids: list[TopicId]
    format: PaperFormat
    status: PaperStatus
    page_count: int = Field(ge=1)
    question_count: int
    total_marks: int
    duration_minutes: int | None = None
    source: PaperSource
    progress: PaperProgress | None = Field(
        default=None, description="Set when the list was requested with a `student_id`."
    )


class Paper(PaperSummary):
    instructions: list[str]
    questions: list[PaperQuestion] = Field(description="In paper order.")


class PaperList(ContractModel):
    papers: list[PaperSummary]


# --- Teacher upload ---
class PaperQuestionInput(ContractModel):
    number: str = Field(min_length=1, max_length=20)
    page: int = Field(ge=1)
    marks: int = Field(ge=1, le=100)
    question_id: QuestionId | None = None
    region: QuestionRegion | None = None


class PaperMetadataInput(ContractModel):
    """JSON sent in the `metadata` form field of `POST /papers` next to the PDF."""

    title: str = Field(min_length=1, max_length=300)
    series: str = Field(min_length=1, max_length=120)
    subject_id: SubjectId
    topic_ids: list[TopicId] = Field(default_factory=list, max_length=20)
    duration_minutes: int | None = Field(default=None, ge=1, le=600)
    instructions: list[str] = Field(default_factory=list, max_length=20)
    source: PaperSource
    questions: list[PaperQuestionInput] = Field(min_length=1, max_length=100)


class PublishPaperRequest(ContractModel):
    teacher_id: TeacherId


# --- Student sessions ---
class PaperAnswer(ContractModel):
    paper_question_id: PaperQuestionId
    text: str = Field(max_length=MAX_ANSWER_CHARS)
    updated_at: UtcDateTime


class PaperSession(ContractModel):
    """A student's working state on a paper. One per student and paper; reopening resumes it."""

    session_id: PaperSessionId
    paper_id: PaperId
    student_id: StudentId
    current_page: int = Field(ge=1)
    zoom: int = Field(ge=MIN_ZOOM, le=MAX_ZOOM, description="Percent of fit-to-width.")
    answers: list[PaperAnswer]
    saved_pages: list[int] = Field(description="Pages the student saved, ascending.")
    version: int = Field(ge=1, description="Send back on save; a stale version gets 409.")
    created_at: UtcDateTime
    updated_at: UtcDateTime


class StartPaperSessionRequest(ContractModel):
    student_id: StudentId


class PaperAnswerInput(ContractModel):
    paper_question_id: PaperQuestionId
    text: str = Field(max_length=MAX_ANSWER_CHARS)


class SavePaperSessionRequest(ContractModel):
    student_id: StudentId
    version: int = Field(ge=1, description="The `version` this save is based on.")
    current_page: int = Field(ge=1)
    zoom: int = Field(ge=MIN_ZOOM, le=MAX_ZOOM)
    answers: list[PaperAnswerInput] = Field(
        default_factory=list,
        max_length=100,
        description="Changed answers only; answers not listed are kept. Empty text clears one.",
    )
    save_page: int | None = Field(
        default=None, ge=1, description="Mark this page as saved (the 'Save page' button)."
    )

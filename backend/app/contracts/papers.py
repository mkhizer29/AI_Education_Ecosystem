"""Past-paper studio contracts (E01, FYP-28): exam papers, their question map and student sessions.

Owner: Khizer (M3, E01–E07). A paper is either an uploaded PDF (`pdf`) or a set of original
exam-style questions laid out as pages by the server (`structured`). Students only ever see
`published` papers, and a paper can only be published when its source passes the licensing
gate (S08): original content, or licensed/permitted content with a license and a recorded
permission. Later issues (E03 analysis, E05 exam mode, E06 marking) build on `PaperSession`.
"""

from typing import Annotated, Literal

from pydantic import Field, model_validator

from app.contracts.common import (
    AssignmentId,
    BoardId,
    ClassId,
    Confidence,
    ContractModel,
    MarkId,
    MisconceptionId,
    PaperAnalysisId,
    PaperAssignmentId,
    PaperHintId,
    PaperId,
    PaperMarkingId,
    PaperQuestionId,
    PaperSessionId,
    QuestionId,
    SnapshotId,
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


# --- Modes (E05, FYP-32) ---
PaperMode = Literal["guided", "exam"]
"""
* guided – practice: no clock, checks and hints as the student's settings allow.
* exam   – timed by the paper's `duration_minutes`; no checks or hints until it is submitted.
"""

PaperSessionStatus = Literal["in_progress", "submitted"]
EXAM_GRACE_SECONDS = 30
"""Saves are still accepted this long after the deadline (a last autosave in flight)."""


class PaperSessionSettings(ContractModel):
    """Guided practice options. An exam always has both off."""

    hints_allowed: bool = Field(default=True, description="Hints offered and on request (E04).")
    instant_feedback: bool = Field(
        default=True,
        description="'Check my working' while practising (E03). Off = feedback after submitting.",
    )


class PaperProgress(ContractModel):
    """A student's saved progress on one paper (shown on the paper list)."""

    session_id: PaperSessionId
    mode: PaperMode = "guided"
    status: PaperSessionStatus = "in_progress"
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
    mode: PaperMode = "guided"
    attempt: int = Field(default=1, ge=1, description="1, 2, ... per paper, student and mode.")
    status: PaperSessionStatus = "in_progress"
    settings: PaperSessionSettings = Field(default_factory=PaperSessionSettings)
    started_at: UtcDateTime
    deadline_at: UtcDateTime | None = Field(default=None, description="Exam only.")
    time_remaining_seconds: int | None = Field(
        default=None, ge=0, description="Exam in progress only, from the server's clock."
    )
    submitted_at: UtcDateTime | None = None
    submit_reason: Literal["student", "time_up"] | None = None
    assignment_id: PaperAssignmentId | None = Field(
        default=None, description="E07: the teacher assignment this attempt is for."
    )
    assigned_question_ids: list[PaperQuestionId] = Field(
        default_factory=list,
        description="E07: the assigned segment; empty means the whole paper.",
    )
    created_at: UtcDateTime
    updated_at: UtcDateTime


class StartPaperSessionRequest(ContractModel):
    student_id: StudentId
    mode: PaperMode = Field(
        default="guided",
        description="Reopens the student's latest session in this mode (unfinished, or submitted "
        "for review), or starts the first attempt (an exam needs the paper's `duration_minutes`).",
    )
    new_attempt: bool = Field(
        default=False,
        description="Start the next attempt when the latest one is submitted (an unfinished "
        "attempt is always resumed).",
    )
    settings: PaperSessionSettings | None = Field(
        default=None, description="Guided only; ignored when resuming."
    )
    assignment_id: PaperAssignmentId | None = Field(
        default=None,
        description="E07: open the attempt for this teacher assignment (its mode and settings "
        "apply; reopening returns the same attempt).",
    )


class UpdatePaperSessionSettings(ContractModel):
    student_id: StudentId
    settings: PaperSessionSettings


class SubmitPaperSessionRequest(ContractModel):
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


# --- Annotation layer (E02, FYP-29) ---
MarkKind = Literal["pen", "highlighter", "underline", "text"]
"""
* pen          – freehand handwriting or drawing.
* highlighter  – wide translucent freehand stroke, drawn under ink.
* underline    – a straight line (two points).
* text         – a typed note anchored at one point.
Erasing removes marks; it is not stored as a mark.
"""

PAGE_UNITS = 1000
"""Mark coordinates are in page units: the page is 1000 wide, y is measured in the same units
(so a portrait A4 page is about 1414 tall). Marks therefore stay aligned at any zoom."""

MAX_MARKS_PER_PAGE = 2000
MAX_POINTS_PER_MARK = 4000
MAX_SNAPSHOT_IMAGE_BYTES = 3 * 1024 * 1024

Coordinate = Annotated[float, Field(ge=-50, le=5000)]


class PaperMark(ContractModel):
    mark_id: MarkId = Field(description="Generated by the client, unique within the session.")
    kind: MarkKind
    color: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    width: float = Field(gt=0, le=60, description="Stroke width in page units.")
    points: list[tuple[Coordinate, Coordinate]] = Field(
        min_length=1, max_length=MAX_POINTS_PER_MARK
    )
    text: str | None = Field(default=None, max_length=500, description="`text` marks only.")
    created_at: UtcDateTime

    @model_validator(mode="after")
    def _shape(self) -> "PaperMark":
        if self.kind == "text" and not (self.text or "").strip():
            raise ValueError("text marks need text")
        if self.kind != "text" and self.text is not None:
            raise ValueError("only text marks have text")
        if self.kind == "underline" and len(self.points) != 2:
            raise ValueError("underline marks have exactly two points")
        return self


class PaperPageInk(ContractModel):
    page: int = Field(ge=1)
    marks: list[PaperMark] = Field(description="In drawing order (later marks on top).")
    page_height: float = Field(gt=0, description="Page height in page units when saved.")
    version: int = Field(ge=1, description="Send back on save; a stale version gets 409.")
    updated_at: UtcDateTime


class PaperInk(ContractModel):
    session_id: PaperSessionId
    pages: list[PaperPageInk] = Field(description="Pages that have been saved, ascending.")


class SavePageInkRequest(ContractModel):
    student_id: StudentId
    version: int | None = Field(
        default=None, ge=1, description="The page's current version; null for its first save."
    )
    page_height: float = Field(gt=0, le=5000)
    marks: list[PaperMark] = Field(max_length=MAX_MARKS_PER_PAGE)


class SubmitInkSnapshotRequest(ContractModel):
    student_id: StudentId
    page: int = Field(ge=1)
    paper_question_id: PaperQuestionId | None = Field(
        default=None, description="The question this working belongs to, if known."
    )
    image_png_base64: str | None = Field(
        default=None,
        description="Optional PNG of the page with the marks drawn on it (for handwriting "
        f"analysis, E03). At most {MAX_SNAPSHOT_IMAGE_BYTES // (1024 * 1024)} MB decoded.",
    )


class InkSnapshot(ContractModel):
    """A frozen copy of one page's marks, submitted for interpretation (E03 analysis)."""

    snapshot_id: SnapshotId
    session_id: PaperSessionId
    paper_id: PaperId
    student_id: StudentId
    page: int
    paper_question_id: PaperQuestionId | None = None
    page_height: float
    marks: list[PaperMark]
    has_image: bool
    status: Literal["submitted", "analysed"] = Field(
        description="`analysed` once an E03 analysis read it; the marks never change."
    )
    created_at: UtcDateTime


class InkSnapshotList(ContractModel):
    snapshots: list[InkSnapshot]


# --- Step-aware analysis (E03, FYP-30) ---
AnalysisSource = Literal["typed", "handwriting"]
"""`typed`: the answer box text. `handwriting`: a submitted ink snapshot (pen strokes read by
the handwriting recogniser, typed notes on the page read as they are)."""

AnalysisStatus = Literal["analysed", "needs_confirmation", "recognition_unavailable", "empty"]
"""
* analysed                 – every line was checked; `steps` holds the verdicts.
* needs_confirmation       – some recognised handwriting is uncertain or unreadable. Nothing is
  marked; the student confirms or corrects `recognized_lines` and asks again.
* recognition_unavailable  – the page has handwriting but no recogniser is configured.
* empty                    – there is no working to analyse.
"""

AnalysisStepVerdict = Literal["correct", "incorrect", "uncertain", "unsupported"]

RECOGNITION_CONFIDENCE_GATE = 0.85
"""Recognised lines below this confidence are never marked; the student confirms them first."""
MAX_ANALYSIS_LINES = 30
MAX_ANALYSIS_LINE_CHARS = 300


class StepLocation(ContractModel):
    """Where a step is: its line in the working and, for handwriting, its band on the page."""

    line: int = Field(ge=1, description="1-based line in the typed answer or recognised working.")
    page: int | None = Field(default=None, ge=1)
    region: QuestionRegion | None = Field(
        default=None, description="Vertical band on the page, as fractions of the page height."
    )


class RecognizedLine(ContractModel):
    line: int = Field(ge=1)
    text: str = Field(max_length=MAX_ANALYSIS_LINE_CHARS)
    confidence: Confidence = Field(description="1.0 for typed notes and confirmed lines.")
    region: QuestionRegion | None = None
    origin: Literal["handwriting", "note", "confirmed"]
    needs_confirmation: bool = Field(
        description="Below the confidence gate, or not readable as a step."
    )


class AnalysisMisconception(ContractModel):
    misconception_id: MisconceptionId
    label: str
    confidence: Confidence


class AnalysedStep(ContractModel):
    index: int = Field(ge=0)
    text: str
    location: StepLocation
    verdict: AnalysisStepVerdict
    confidence: Confidence | None = Field(default=None, description="Checker confidence.")
    recognition_confidence: Confidence | None = Field(
        default=None, description="Handwriting only; null for typed and confirmed lines."
    )
    feedback: str | None = None
    misconception: AnalysisMisconception | None = None


class PaperAnalysis(ContractModel):
    analysis_id: PaperAnalysisId
    session_id: PaperSessionId
    paper_id: PaperId
    student_id: StudentId
    paper_question_id: PaperQuestionId
    question_number: str
    source: AnalysisSource
    snapshot_id: SnapshotId | None = None
    status: AnalysisStatus
    recognized_lines: list[RecognizedLine] = Field(
        description="Handwriting only: what was read, for the student to confirm."
    )
    steps: list[AnalysedStep] = Field(description="Empty unless `status` is `analysed`.")
    first_divergence: int | None = Field(
        default=None, description="Index of the first incorrect step, if any."
    )
    final_answer_reached: bool = Field(
        description="The correct steps solve for every unknown of the question."
    )
    summary: str
    hint: "PaperHint | None" = Field(
        default=None,
        description="E04: a gentle hint offered at this checkpoint (first wrong step), unless "
        "hints are muted or snoozed. Never set when the working is on track.",
    )
    created_at: UtcDateTime


class ConfirmedLine(ContractModel):
    text: str = Field(min_length=1, max_length=MAX_ANALYSIS_LINE_CHARS)
    region: QuestionRegion | None = None


class RequestPaperAnalysis(ContractModel):
    student_id: StudentId
    paper_question_id: PaperQuestionId
    source: AnalysisSource
    snapshot_id: SnapshotId | None = Field(
        default=None, description="Required for `handwriting`: the snapshot to read."
    )
    confirmed_lines: list[ConfirmedLine] | None = Field(
        default=None,
        max_length=MAX_ANALYSIS_LINES,
        description="Handwriting only: the student's confirmed or corrected reading. When set, "
        "the recogniser is not called again.",
    )

    @model_validator(mode="after")
    def _shape(self) -> "RequestPaperAnalysis":
        if self.source == "handwriting" and self.snapshot_id is None:
            raise ValueError("handwriting analysis needs a snapshot_id")
        if self.source == "typed" and (self.snapshot_id or self.confirmed_lines is not None):
            raise ValueError("typed analysis reads the saved answer; no snapshot or lines")
        return self


class PaperAnalysisList(ContractModel):
    analyses: list[PaperAnalysis]


# --- Progressive contextual hints (E04, FYP-31) ---
PaperHintLevel = Literal[1, 2, 3]
"""1 = gentle (look again at the line), 2 = conceptual (the idea or the common slip),
3 = guided (the next step to write). Never the full solution."""

PAPER_HINT_STYLES = {1: "gentle", 2: "conceptual", 3: "guided"}
MAX_PAPER_HINT_LEVEL = 3
MAX_SNOOZE_MINUTES = 120


class PaperHint(ContractModel):
    """A hint tied to one analysis of a question's working and, when it repairs a mistake, to
    the step it is about."""

    hint_id: PaperHintId
    session_id: PaperSessionId
    paper_question_id: PaperQuestionId
    analysis_id: PaperAnalysisId
    step_index: int | None = Field(
        default=None, ge=0, description="The wrong step this hint repairs; null = next step."
    )
    level: PaperHintLevel
    style: Literal["gentle", "conceptual", "guided"]
    alternative: bool = Field(description="Another way of explaining the same level.")
    trigger: Literal["checkpoint", "requested"] = Field(
        description="`checkpoint`: offered when an analysis found a wrong step. `requested`: "
        "the student asked."
    )
    text: str
    misconception_id: MisconceptionId | None = None
    reveals_answer: bool = Field(default=False, description="Always false: hints never do.")
    created_at: UtcDateTime


class PaperHintList(ContractModel):
    hints: list[PaperHint]


class RequestPaperHint(ContractModel):
    student_id: StudentId
    analysis_id: PaperAnalysisId = Field(description="The checked working the hint is about.")
    alternative: bool = Field(
        default=False,
        description="Explain the latest hint's level another way instead of going a level up.",
    )


class PaperHintPreferences(ContractModel):
    session_id: PaperSessionId
    muted: bool = Field(description="No checkpoint hints. Asking for a hint still works.")
    snoozed_until: UtcDateTime | None = Field(
        default=None, description="No checkpoint hints until then."
    )


class UpdatePaperHintPreferences(ContractModel):
    student_id: StudentId
    muted: bool | None = None
    snooze_minutes: int | None = Field(
        default=None, ge=0, le=MAX_SNOOZE_MINUTES, description="0 ends a snooze."
    )


PaperAnalysis.model_rebuild()


# --- Marking and worked review (E06, FYP-33) ---
MarkCategory = Literal["M", "A"]
"""Mark-scheme style categories: M = method (may be implied by later correct work),
A = accuracy (a correct value, dependent on a method mark)."""

QuestionMarkStatus = Literal["marked", "needs_review", "blank", "unsupported"]
"""
* marked        – every line was recognised; `awarded` is the score.
* needs_review  – some lines couldn't be checked (or the reading wasn't confirmed). The score
  is only `provisional`; a teacher decides. Never counted in `total_awarded`.
* blank         – no working: 0.
* unsupported   – the question isn't linked to a checkable curriculum question.
"""


class MarkPoint(ContractModel):
    code: str = Field(description="As in a mark scheme, e.g. 'M1', 'A1'.")
    category: MarkCategory
    description: str
    awarded: bool
    step_index: int | None = Field(default=None, description="The step that earned it.")
    note: str | None = Field(default=None, description="Why it was or wasn't given.")


class MarkedStep(ContractModel):
    index: int = Field(ge=0)
    text: str
    verdict: AnalysisStepVerdict
    earned: list[str] = Field(description="Codes of marks earned at this step.")
    feedback: str | None = None


class WorkedStep(ContractModel):
    expression: str
    latex: str | None = None
    explanation: str


class QuestionMarking(ContractModel):
    paper_question_id: PaperQuestionId
    question_number: str
    max_marks: int = Field(ge=1)
    status: QuestionMarkStatus
    awarded: int | None = Field(default=None, ge=0, description="Null unless `marked`/`blank`.")
    provisional: int | None = Field(
        default=None, ge=0, description="`needs_review` only: what the recognised lines earn."
    )
    review_reason: str | None = None
    source: AnalysisSource | None = Field(
        default=None, description="Where the working came from (null when blank)."
    )
    points: list[MarkPoint]
    steps: list[MarkedStep]
    worked_solution: list[WorkedStep] = Field(
        description="The reference solution (original curriculum content), shown in review."
    )


class PaperMarking(ContractModel):
    marking_id: PaperMarkingId
    session_id: PaperSessionId
    paper_id: PaperId
    student_id: StudentId
    mode: PaperMode
    attempt: int
    total_awarded: int = Field(ge=0, description="Sum over `marked` and `blank` questions.")
    total_marked: int = Field(ge=0, description="Marks available on those questions.")
    max_marks: int = Field(ge=0, description="The whole paper.")
    needs_review_count: int = Field(ge=0)
    questions: list[QuestionMarking]
    created_at: UtcDateTime


class RequestPaperMarking(ContractModel):
    student_id: StudentId


# --- Teacher-linked paper assignments and remediation (E07, FYP-34) ---
PaperAssignmentStatus = Literal["assigned", "in_progress", "submitted"]
"""Follows the student's attempt: none yet, started, handed in."""


class CreatePaperAssignmentRequest(ContractModel):
    teacher_id: TeacherId
    class_id: ClassId
    student_ids: list[StudentId] = Field(min_length=1, max_length=200)
    paper_id: PaperId
    paper_question_ids: list[PaperQuestionId] = Field(
        default_factory=list,
        max_length=50,
        description="The segment to attempt; empty means the whole paper.",
    )
    mode: PaperMode = "guided"
    settings: PaperSessionSettings | None = Field(
        default=None, description="Guided only (an exam has hints and checking off)."
    )
    note: str | None = Field(default=None, max_length=1000)
    due_at: UtcDateTime | None = None


class AssignmentScore(ContractModel):
    awarded: int = Field(ge=0)
    marked: int = Field(ge=0, description="Marks available on the questions that were scored.")
    needs_review: int = Field(ge=0)


class PaperAssignment(ContractModel):
    """One per student (a request for several students creates one each)."""

    assignment_id: PaperAssignmentId
    teacher_id: TeacherId
    class_id: ClassId
    student_id: StudentId
    paper_id: PaperId
    paper_title: str
    paper_series: str
    paper_question_ids: list[PaperQuestionId] = Field(description="Always the resolved segment.")
    question_numbers: list[str]
    whole_paper: bool
    mode: PaperMode
    settings: PaperSessionSettings
    note: str | None = None
    due_at: UtcDateTime | None = None
    status: PaperAssignmentStatus
    session_id: PaperSessionId | None = None
    submitted_at: UtcDateTime | None = None
    score: AssignmentScore | None = Field(
        default=None, description="From the latest marking of the submitted attempt."
    )
    created_at: UtcDateTime


class PaperAssignmentList(ContractModel):
    assignments: list[PaperAssignment]


class AssignmentQuestionReview(ContractModel):
    paper_question_id: PaperQuestionId
    question_number: str
    max_marks: int
    question_id: QuestionId | None = None
    answer: str = Field(description="The typed answer ('' if none).")
    analysis: PaperAnalysis | None = Field(
        default=None, description="The latest step check (E03), with the steps' verdicts."
    )
    hints: list[PaperHint] = Field(description="Hints the student was shown (E04).")
    marking: QuestionMarking | None = None


class PaperWeakness(ContractModel):
    misconception_id: MisconceptionId
    label: str
    occurrences: int = Field(ge=1)
    question_numbers: list[str]


class PaperAssignmentReview(ContractModel):
    """What the teacher sees for one student's assignment."""

    assignment: PaperAssignment
    questions: list[AssignmentQuestionReview]
    weaknesses: list[PaperWeakness] = Field(description="Most frequent first.")
    lost_marks_question_numbers: list[str] = Field(
        description="Marked questions below full marks, or flagged for review."
    )
    topic_id: TopicId | None = Field(default=None, description="For targeted revision.")
    suggested_question_ids: list[QuestionId] = Field(
        description="Original practice questions for revision, those that exercise the top "
        "weakness first."
    )
    remediation_assignment_ids: list[AssignmentId] = Field(
        description="Revision already set from this review."
    )


class CreatePaperRemediationRequest(ContractModel):
    teacher_id: TeacherId
    question_ids: list[QuestionId] = Field(
        default_factory=list,
        max_length=20,
        description="Practice questions; empty uses the review's suggestions.",
    )
    focus_misconception_id: MisconceptionId | None = Field(
        default=None, description="Defaults to the top weakness."
    )
    note: str | None = Field(default=None, max_length=1000)

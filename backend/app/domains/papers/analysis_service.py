"""Step-aware analysis of past-paper working (E03, FYP-30). Owner: Khizer.

A student asks for one question's working to be checked, either the typed answer box or a
submitted ink snapshot (E02). Each line of working becomes a step, which the practice step
checker (P13, symbolic) marks against the linked curriculum question's reference solution, with
the known-mistake matcher (A05) naming a misconception when the slip is a familiar one. The
result says where the working first diverges and whether the answer was reached.

Confidence gates, so the analysis never invents an error:

* Handwritten lines come from a recogniser with a confidence each. If any line is below
  `RECOGNITION_CONFIDENCE_GATE`, or can't be read as a step, nothing is marked: the analysis
  is `needs_confirmation` and returns what was read. The student confirms or corrects the lines
  and asks again with `confirmed_lines`, which are then checked as typed.
* Lines the checker can't decide (non-linear, prose) are `uncertain`/`unsupported`, never
  `incorrect`.
* With pen working on the page and no recogniser configured, the answer is
  `recognition_unavailable` rather than a guess.

Analyses are stored (immutable) so a later issue (E06 marking, E07 remediation) can read them.
"""

import logging
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.contracts.curriculum import QuestionWithReference
from app.contracts.papers import (
    MAX_ANALYSIS_LINE_CHARS,
    MAX_ANALYSIS_LINES,
    RECOGNITION_CONFIDENCE_GATE,
    AnalysedStep,
    AnalysisMisconception,
    AnalysisStepVerdict,
    PaperAnalysis,
    PaperAnalysisList,
    QuestionRegion,
    RecognizedLine,
    RequestPaperAnalysis,
    StepLocation,
)
from app.core.config import Settings
from app.core.errors import AppError, not_found
from app.db.base import new_id, utcnow
from app.db.models import (
    MisconceptionRow,
    PaperAnalysisRow,
    PaperInkSnapshotRow,
    PaperQuestionRow,
    PaperRow,
    PaperSessionRow,
)
from app.domains.learning import curriculum_service
from app.domains.learning.step_checker import (
    UnsupportedStep,
    check_step,
    parse_step,
    solved_variables,
)
from app.domains.papers import hint_service, service
from app.domains.papers.recognition import HandwritingRecognizer
from app.domains.teacher.providers import ProviderError
from app.domains.teacher.qa_service import provider_failure
from app.domains.teacher.recording_service import as_utc, reference_error, storage_root

logger = logging.getLogger("app.papers.analysis")


@dataclass
class _Line:
    text: str
    page: int | None
    region: QuestionRegion | None
    recognition_confidence: float | None


@dataclass
class _Context:
    session: PaperSessionRow
    paper: PaperRow
    question_row: PaperQuestionRow
    question: QuestionWithReference


def _context(db: Session, session_id: str, body: RequestPaperAnalysis) -> _Context:
    session = service.owned_session(db, session_id, body.student_id)
    if not service.settings_of(session).instant_feedback and session.status == "in_progress":
        raise AppError(
            409,
            "conflict",
            "Your working is checked after you submit"
            + (" the exam." if session.mode == "exam" else "."),
            {"reason": "feedback_after_submit", "mode": session.mode},
        )
    paper = service.viewable(db, session.paper_id, None)
    row = db.get(PaperQuestionRow, body.paper_question_id)
    if row is None or row.paper_id != paper.id:
        raise reference_error(
            "paper_question_id", f"Question '{body.paper_question_id}' is not on this paper."
        )
    if row.question_id is None:
        raise AppError(
            409,
            "conflict",
            "This question isn't linked to a curriculum question, so its working can't be "
            "checked yet.",
            {"reason": "not_checkable", "paper_question_id": row.id},
        )
    question = curriculum_service.get_question_with_reference(db, row.question_id)
    return _Context(session, paper, row, question)


def _band(region: QuestionRegion | None) -> tuple[float, float] | None:
    return (region.top, region.bottom) if region else None


def _region(top: float | None, bottom: float | None) -> QuestionRegion | None:
    if top is None or bottom is None or bottom <= top:
        return None
    return QuestionRegion(top=round(top, 4), bottom=round(bottom, 4))


def _readable(text: str, variables: list[str]) -> bool:
    try:
        parse_step(text, variables)
    except UnsupportedStep:
        return False
    return True


# --- Gathering the lines of working ----------------------------------------------------------


def _typed_lines(ctx: _Context) -> list[_Line]:
    answer = (ctx.session.answers or {}).get(ctx.question_row.id) or {}
    lines = [line.strip() for line in str(answer.get("text") or "").splitlines()]
    region = (
        QuestionRegion.model_validate(ctx.question_row.region) if ctx.question_row.region else None
    )
    return [
        _Line(text[:MAX_ANALYSIS_LINE_CHARS], ctx.question_row.page, region, None)
        for text in lines
        if text
    ][:MAX_ANALYSIS_LINES]


@dataclass
class _Reading:
    lines: list[RecognizedLine]
    unavailable: str | None = None  # why handwriting couldn't be read


def _in_band(y_fraction: float, band: tuple[float, float] | None) -> bool:
    return band is None or band[0] <= y_fraction <= band[1]


def _read_snapshot(
    db: Session,
    settings: Settings,
    recognizer: HandwritingRecognizer | None,
    ctx: _Context,
    snapshot: PaperInkSnapshotRow,
) -> _Reading:
    """Typed notes are read as written; pen strokes go to the recogniser."""
    page_height = snapshot.page_height or 1.0
    on_question_page = snapshot.page == ctx.question_row.page
    band = _band(
        QuestionRegion.model_validate(ctx.question_row.region)
        if on_question_page and ctx.question_row.region
        else None
    )
    found: list[tuple[float, RecognizedLine]] = []
    has_pen = False
    for mark in snapshot.marks or []:
        ys = [p[1] / page_height for p in mark.get("points") or []]
        if not ys:
            continue
        middle = sum(ys) / len(ys)
        if not _in_band(middle, band):
            continue
        if mark.get("kind") == "text":
            top = min(ys)
            found.append(
                (
                    top,
                    RecognizedLine(
                        line=1,
                        text=" ".join(str(mark.get("text") or "").split())[
                            :MAX_ANALYSIS_LINE_CHARS
                        ],
                        confidence=1.0,
                        region=_region(max(0.0, top - 0.01), min(1.0, top + 0.03)),
                        origin="note",
                        needs_confirmation=False,
                    ),
                )
            )
        elif mark.get("kind") == "pen":
            has_pen = True

    unavailable = None
    if has_pen:
        if recognizer is None:
            unavailable = (
                "Reading handwriting isn't set up here, so your pen working can't be checked. "
                "Type the steps in the answer box (or as typed notes) to have them checked."
            )
        elif snapshot.image_path is None:
            unavailable = "This snapshot has no page image to read. Send your working again."
        else:
            image = (storage_root(settings) / snapshot.image_path).resolve()
            try:
                data = image.read_bytes()
            except OSError:
                data = None
            if data is None:
                unavailable = "The page image for this snapshot is missing. Send it again."
            else:
                variables = ctx.question.answer_variables
                try:
                    lines = recognizer.recognise(data, variables=variables, band=band)
                except ProviderError as exc:
                    raise provider_failure(exc) from exc
                for line in lines[:MAX_ANALYSIS_LINES]:
                    readable = _readable(line.text, variables)
                    found.append(
                        (
                            line.top if line.top is not None else 2.0,
                            RecognizedLine(
                                line=1,
                                text=line.text[:MAX_ANALYSIS_LINE_CHARS],
                                confidence=round(line.confidence, 3),
                                region=_region(line.top, line.bottom),
                                origin="handwriting",
                                needs_confirmation=(
                                    line.confidence < RECOGNITION_CONFIDENCE_GATE or not readable
                                ),
                            ),
                        )
                    )
    found.sort(key=lambda item: item[0])
    lines = [
        line.model_copy(update={"line": number})
        for number, (_, line) in enumerate(found[:MAX_ANALYSIS_LINES], start=1)
    ]
    return _Reading(lines, unavailable)


# --- Checking ----------------------------------------------------------------------------------


def _misconception(db: Session, misconception_id: str | None, confidence: float | None):
    if misconception_id is None:
        return None
    row = db.get(MisconceptionRow, misconception_id)
    if row is None:
        return None
    return AnalysisMisconception(
        misconception_id=row.id, label=row.label, confidence=confidence or 0.0
    )


def _check(db: Session, ctx: _Context, lines: list[_Line]) -> tuple[list[AnalysedStep], bool]:
    variables = ctx.question.answer_variables
    steps: list[AnalysedStep] = []
    solved: set[str] = set()
    for index, line in enumerate(lines):
        outcome = check_step(line.text, variables, ctx.question.reference)
        verdict: AnalysisStepVerdict = outcome.verdict  # type: ignore[assignment]
        if verdict == "correct":
            solved |= solved_variables(outcome.equations)
        steps.append(
            AnalysedStep(
                index=index,
                text=line.text,
                location=StepLocation(line=index + 1, page=line.page, region=line.region),
                verdict=verdict,
                confidence=outcome.confidence,
                recognition_confidence=line.recognition_confidence,
                feedback=outcome.feedback,
                misconception=_misconception(
                    db, outcome.misconception_id, outcome.misconception_confidence
                ),
            )
        )
    reached = bool(variables) and set(variables) <= solved
    return steps, reached


def _summary(steps: list[AnalysedStep], reached: bool, variables: list[str]) -> str:
    wrong = next((s for s in steps if s.verdict == "incorrect"), None)
    unchecked = sum(1 for s in steps if s.verdict in ("uncertain", "unsupported"))
    if wrong is not None:
        text = f"Line {wrong.location.line} is where your working first goes wrong."
        if wrong.misconception:
            text += f" It looks like: {wrong.misconception.label.rstrip('.')}."
        return text
    if reached:
        if unchecked:
            return (
                f"You reached the answer. {unchecked} line(s) couldn't be checked, "
                "but nothing is wrong."
            )
        return "Every line checks out and you reached the answer."
    note = f" {unchecked} line(s) couldn't be checked." if unchecked else ""
    return (
        f"No mistakes so far.{note} Keep going until you have "
        f"{', '.join(f'{v} = ...' for v in variables)}."
    )


# --- Public ------------------------------------------------------------------------------------


def _contract(row: PaperAnalysisRow) -> PaperAnalysis:
    return PaperAnalysis(
        analysis_id=row.id,
        session_id=row.session_id,
        paper_id=row.paper_id,
        student_id=row.student_id,
        paper_question_id=row.paper_question_id,
        source=row.source,
        snapshot_id=row.snapshot_id,
        status=row.status,
        created_at=as_utc(row.created_at),
        **row.result,
    )


def request_analysis(
    db: Session,
    settings: Settings,
    recognizer: HandwritingRecognizer | None,
    session_id: str,
    body: RequestPaperAnalysis,
) -> PaperAnalysis:
    ctx = _context(db, session_id, body)
    variables = ctx.question.answer_variables
    recognized: list[RecognizedLine] = []
    snapshot: PaperInkSnapshotRow | None = None
    status = "analysed"
    summary = ""
    lines: list[_Line] = []

    if body.source == "typed":
        lines = _typed_lines(ctx)
    else:
        snapshot = db.get(PaperInkSnapshotRow, body.snapshot_id)
        if snapshot is None or snapshot.session_id != ctx.session.id:
            raise not_found("Snapshot", body.snapshot_id or "")
        if snapshot.paper_question_id not in (None, ctx.question_row.id):
            raise reference_error(
                "paper_question_id", "This snapshot was sent for a different question."
            )
        if body.confirmed_lines is not None:
            recognized = [
                RecognizedLine(
                    line=number,
                    text=" ".join(item.text.split()),
                    confidence=1.0,
                    region=item.region,
                    origin="confirmed",
                    needs_confirmation=False,
                )
                for number, item in enumerate(body.confirmed_lines, start=1)
                if item.text.strip()
            ]
        else:
            reading = _read_snapshot(db, settings, recognizer, ctx, snapshot)
            recognized = reading.lines
            if reading.unavailable:
                status, summary = "recognition_unavailable", reading.unavailable
        lines = [
            _Line(
                line.text,
                snapshot.page,
                line.region,
                line.confidence if line.origin == "handwriting" else None,
            )
            for line in recognized
        ]

    steps: list[AnalysedStep] = []
    reached = False
    if status == "analysed":
        doubtful = [line for line in recognized if line.needs_confirmation]
        if not lines:
            status, summary = "empty", "There's no working to check for this question yet."
        elif doubtful:
            status = "needs_confirmation"
            summary = (
                f"I couldn't read {len(doubtful)} line(s) with confidence. Check what I read, "
                "correct it, and I'll mark it. Nothing has been marked yet."
            )
        else:
            steps, reached = _check(db, ctx, lines)
            summary = _summary(steps, reached, variables)

    first_divergence = next((s.index for s in steps if s.verdict == "incorrect"), None)
    row = PaperAnalysisRow(
        id=new_id("pan"),
        session_id=ctx.session.id,
        paper_id=ctx.paper.id,
        student_id=body.student_id,
        paper_question_id=ctx.question_row.id,
        source=body.source,
        snapshot_id=snapshot.id if snapshot else None,
        status=status,
        result={
            "question_number": ctx.question_row.number,
            "recognized_lines": [line.model_dump(mode="json") for line in recognized],
            "steps": [step.model_dump(mode="json") for step in steps],
            "first_divergence": first_divergence,
            "final_answer_reached": reached,
            "summary": summary,
        },
        created_at=utcnow(),
    )
    db.add(row)
    if snapshot is not None and status == "analysed":
        snapshot.status = "analysed"
    hint = hint_service.checkpoint_hint(db, row, ctx.question)  # E04: only on a wrong step
    db.commit()
    logger.info(
        "paper.analysis session=%s question=%s source=%s status=%s steps=%d divergence=%s",
        ctx.session.id,
        ctx.question_row.id,
        body.source,
        status,
        len(steps),
        first_divergence,
    )
    return _contract(row).model_copy(update={"hint": hint})


def list_analyses(
    db: Session, session_id: str, student_id: str, paper_question_id: str | None
) -> PaperAnalysisList:
    service.owned_session(db, session_id, student_id)
    query = select(PaperAnalysisRow).where(PaperAnalysisRow.session_id == session_id)
    if paper_question_id is not None:
        query = query.where(PaperAnalysisRow.paper_question_id == paper_question_id)
    rows = db.scalars(query.order_by(PaperAnalysisRow.created_at, PaperAnalysisRow.id))
    return PaperAnalysisList(analyses=[_contract(r) for r in rows])

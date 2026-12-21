"""Progressive contextual hints on past-paper working (E04, FYP-31). Owner: Khizer.

Hints build on an E03 analysis of a question's working, so every hint is tied to that
analysis and, when it repairs a mistake, to the wrong step (`step_index`). The ladder:

1. gentle      – look again at line N, with the idea behind the step
2. conceptual  – the common slip (A05 known mistake) or the method, as a question
3. guided      – the next step to write (never a value the student hasn't found)

Checkpoints: when an analysis finds a wrong step, a level-1 hint is offered with it, unless the
student muted or snoozed hints. Working that is on track gets no checkpoint hint, so correct
progress is never interrupted. The student can always ask for the next level, or for the
current level explained another way (`alternative`). Text comes from the rule-based P14
generator (`hint_generator`), whose last-line guard refuses any text that states an unknown the
student hasn't found, so a hint never reveals the solution.
"""

import logging
from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.contracts.curriculum import QuestionWithReference
from app.contracts.papers import (
    MAX_PAPER_HINT_LEVEL,
    PAPER_HINT_STYLES,
    PaperHint,
    PaperHintList,
    PaperHintPreferences,
    RequestPaperHint,
    UpdatePaperHintPreferences,
)
from app.core.errors import AppError, not_found
from app.db.base import new_id, utcnow
from app.db.models import (
    ConceptRow,
    MisconceptionRow,
    PaperAnalysisRow,
    PaperHintPrefsRow,
    PaperHintRow,
    PaperQuestionRow,
    PaperSessionRow,
)
from app.domains.learning import curriculum_service
from app.domains.learning.hint_generator import (
    HintContext,
    RepairContext,
    _question,
    _safe,
    _strategy,
    build_hint,
    next_reference_step,
)
from app.domains.learning.step_checker import (
    Equation,
    UnsupportedStep,
    parse_step,
    solved_variables,
)
from app.domains.papers import service
from app.domains.teacher.recording_service import as_utc

logger = logging.getLogger("app.papers.hints")


def _conflict(message: str, reason: str, **details) -> AppError:
    return AppError(409, "conflict", message, {"reason": reason, **details})


def _contract(row: PaperHintRow) -> PaperHint:
    return PaperHint(
        hint_id=row.id,
        session_id=row.session_id,
        paper_question_id=row.paper_question_id,
        analysis_id=row.analysis_id,
        step_index=row.step_index,
        level=row.level,
        style=PAPER_HINT_STYLES[row.level],
        alternative=row.alternative,
        trigger=row.trigger,
        text=row.text,
        misconception_id=row.misconception_id,
        created_at=as_utc(row.created_at),
    )


# --- Hint text ---------------------------------------------------------------------------------


def _correct_equations(steps: list[dict], upto: int | None, variables: list[str]):
    equations: list[Equation] = []
    for step in steps if upto is None else steps[:upto]:
        if step["verdict"] != "correct":
            continue
        try:
            equations.extend(parse_step(step["text"], variables))
        except UnsupportedStep:
            continue
    return equations


def _repair(db: Session, step: dict, question: QuestionWithReference) -> RepairContext:
    match = step.get("misconception") or {}
    misconception = db.get(MisconceptionRow, match["misconception_id"]) if match else None
    concept = (
        db.get(ConceptRow, misconception.concept_id)
        if misconception and misconception.concept_id
        else None
    )
    mistake = next(
        (
            m
            for m in question.reference.known_mistakes
            if misconception and m.misconception_id == misconception.id
        ),
        None,
    )
    return RepairContext(
        misconception_id=misconception.id if misconception else None,
        concept_description=concept.description if concept else None,
        mistake_explanation=mistake.explanation if mistake else None,
    )


def _context(
    db: Session, analysis: PaperAnalysisRow, question: QuestionWithReference, level: int
) -> tuple[HintContext, dict | None]:
    variables = question.answer_variables
    steps = analysis.result.get("steps") or []
    divergence = analysis.result.get("first_divergence")
    wrong = steps[divergence] if divergence is not None else None
    correct = _correct_equations(steps, divergence, variables)
    ctx = HintContext(
        level=level,
        variables=variables,
        final_answer=question.reference.final_answer,
        solved=solved_variables(correct),
        next_step=next_reference_step(question.reference, variables, correct),
        repair=_repair(db, wrong, question) if wrong else None,
    )
    return ctx, wrong


def hint_text(ctx: HintContext, wrong: dict | None, alternative: bool) -> str:
    line = wrong["location"]["line"] if wrong else None
    if not alternative:
        text = build_hint(ctx).text
        if line is not None and ctx.level == 1:
            text = f"Line {line}: {text}"
        return text
    strategy = _strategy(ctx.next_step)
    if ctx.repair is not None:
        before = "the question's equations" if line == 1 else "the line before"
        if ctx.level == 1:
            text = (
                f"Read line {line} again term by term and compare it with {before}. "
                f"{strategy.concept}"
            )
        elif ctx.level == 2:
            text = f"Think about the method rather than the arithmetic. {_question(ctx, strategy)}"
        else:
            restart = (
                "Start again from the question's equations"
                if line == 1
                else f"Go back to the last line that was right, before line {line},"
            )
            text = f"{restart} and redo the next step. {_question(ctx, strategy)}"
    elif ctx.level == 1:
        text = _question(ctx, strategy)
    elif ctx.level == 2:
        text = strategy.concept
    else:
        text = f"{_question(ctx, strategy)} Write that step down, then check it."
    return _safe(text, ctx)


# --- Preferences -------------------------------------------------------------------------------


def _prefs_row(db: Session, session_id: str) -> PaperHintPrefsRow | None:
    return db.get(PaperHintPrefsRow, session_id)


def _prefs(session_id: str, row: PaperHintPrefsRow | None) -> PaperHintPreferences:
    until = as_utc(row.snoozed_until) if row and row.snoozed_until else None
    if until is not None and until <= utcnow():
        until = None
    return PaperHintPreferences(
        session_id=session_id, muted=bool(row and row.muted), snoozed_until=until
    )


def get_preferences(db: Session, session_id: str, student_id: str) -> PaperHintPreferences:
    service.owned_session(db, session_id, student_id)
    return _prefs(session_id, _prefs_row(db, session_id))


def update_preferences(
    db: Session, session_id: str, body: UpdatePaperHintPreferences
) -> PaperHintPreferences:
    service.owned_session(db, session_id, body.student_id)
    row = _prefs_row(db, session_id)
    if row is None:
        row = PaperHintPrefsRow(session_id=session_id, muted=False, snoozed_until=None)
        db.add(row)
    if body.muted is not None:
        row.muted = body.muted
    if body.snooze_minutes is not None:
        row.snoozed_until = (
            utcnow() + timedelta(minutes=body.snooze_minutes) if body.snooze_minutes else None
        )
    db.commit()
    prefs = _prefs(session_id, row)
    logger.info(
        "paper.hint_preferences session=%s muted=%s snoozed_until=%s",
        session_id,
        prefs.muted,
        prefs.snoozed_until,
    )
    return prefs


# --- Hints -------------------------------------------------------------------------------------


def _add(
    db: Session,
    analysis: PaperAnalysisRow,
    question: QuestionWithReference,
    level: int,
    alternative: bool,
    trigger: str,
) -> PaperHintRow:
    ctx, wrong = _context(db, analysis, question, level)
    row = PaperHintRow(
        id=new_id("phn"),
        session_id=analysis.session_id,
        paper_question_id=analysis.paper_question_id,
        analysis_id=analysis.id,
        step_index=wrong["index"] if wrong else None,
        level=level,
        alternative=alternative,
        trigger=trigger,
        text=hint_text(ctx, wrong, alternative),
        misconception_id=ctx.repair.misconception_id if ctx.repair else None,
        created_at=utcnow(),
    )
    db.add(row)
    logger.info(
        "paper.hint analysis=%s step=%s level=%d alternative=%s trigger=%s",
        analysis.id,
        row.step_index,
        level,
        alternative,
        trigger,
    )
    return row


def checkpoint_hint(
    db: Session, analysis: PaperAnalysisRow, question: QuestionWithReference
) -> PaperHint | None:
    """Offer a gentle hint with an analysis that found a wrong step. Caller commits."""
    if analysis.status != "analysed" or analysis.result.get("first_divergence") is None:
        return None
    session = db.get(PaperSessionRow, analysis.session_id)
    if session is None or not service.settings_of(session).hints_allowed:
        return None
    prefs = _prefs(analysis.session_id, _prefs_row(db, analysis.session_id))
    if prefs.muted or prefs.snoozed_until is not None:
        return None
    db.flush()  # the analysis row must exist before a hint refers to it
    return _contract(_add(db, analysis, question, 1, False, "checkpoint"))


def request_hint(db: Session, session_id: str, body: RequestPaperHint) -> PaperHint:
    session = service.owned_session(db, session_id, body.student_id)
    if not service.settings_of(session).hints_allowed:
        raise _conflict(
            "Hints are off" + (" in an exam." if session.mode == "exam" else " for this practice."),
            "hints_off",
            mode=session.mode,
        )
    service.viewable(db, session.paper_id, None)
    analysis = db.get(PaperAnalysisRow, body.analysis_id)
    if analysis is None or analysis.session_id != session_id:
        raise not_found("Analysis", body.analysis_id)
    if analysis.status != "analysed":
        raise _conflict(
            "Check your working first: hints follow what the check found.", "not_analysed"
        )
    paper_question = db.get(PaperQuestionRow, analysis.paper_question_id)
    if paper_question is None or paper_question.question_id is None:  # pragma: no cover
        raise _conflict("This question can't be checked, so it has no hints.", "not_checkable")
    question = curriculum_service.get_question_with_reference(db, paper_question.question_id)

    shown = db.scalar(
        select(func.max(PaperHintRow.level)).where(
            PaperHintRow.analysis_id == analysis.id, PaperHintRow.alternative.is_(False)
        )
    )
    if body.alternative:
        if shown is None:
            raise _conflict("Ask for a hint first.", "no_hint_yet")
        level = shown
    else:
        level = (shown or 0) + 1
        if level > MAX_PAPER_HINT_LEVEL:
            raise _conflict(
                "That's every hint for this working. Try the step, then check your working "
                "again, or ask for the last hint explained another way.",
                "max_level",
                max_level=MAX_PAPER_HINT_LEVEL,
            )
    row = _add(db, analysis, question, level, body.alternative, "requested")
    db.commit()
    return _contract(row)


def list_hints(
    db: Session, session_id: str, student_id: str, paper_question_id: str | None
) -> PaperHintList:
    service.owned_session(db, session_id, student_id)
    query = select(PaperHintRow).where(PaperHintRow.session_id == session_id)
    if paper_question_id is not None:
        query = query.where(PaperHintRow.paper_question_id == paper_question_id)
    rows = db.scalars(query.order_by(PaperHintRow.created_at, PaperHintRow.id))
    return PaperHintList(hints=[_contract(r) for r in rows])

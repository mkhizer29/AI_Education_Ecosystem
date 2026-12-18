"""Question marking and worked review (E06, FYP-33). Owner: Khizer.

A submitted attempt (E05) is marked question by question. The working (the typed answer, or a
confirmed handwriting analysis from E03 when nothing was typed) is checked line by line with
the P13 symbolic checker, then scored against a mark scheme built for the question type
(simultaneous linear equations):

* M marks (method; may be implied by later correct work)
    - "combine": a correct new equation in both unknowns, e.g. after scaling (4-mark questions)
    - "eliminate": a correct equation in one unknown that isn't yet the answer, e.g. 3x = 9
    - "substitute": a correct equation in the other unknown (5+ mark questions)
* A marks (accuracy), one per unknown: the correct value stated, dependent on an M mark, so a
  bare answer with no working earns no marks (the paper asks for method).

`mark_question` is a pure function, so the same working always gets the same score. Work the
checker can't read (prose, non-linear, unconfirmed handwriting) makes the question
`needs_review`: the score is shown only as `provisional`, kept out of the total, and the reason
is given, instead of grading it confidently. Worked solutions come from the linked curriculum
question's reference steps, which are original content (S08); a board's own mark scheme is
never reproduced.
"""

import logging
import re
from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.contracts.curriculum import QuestionWithReference
from app.contracts.papers import (
    MarkedStep,
    MarkPoint,
    PaperMarking,
    QuestionMarking,
    RequestPaperMarking,
    WorkedStep,
)
from app.core.errors import AppError, not_found
from app.db.base import new_id, utcnow
from app.db.models import PaperAnalysisRow, PaperMarkingRow, PaperQuestionRow, PaperSessionRow
from app.domains.learning import curriculum_service
from app.domains.learning.step_checker import (
    Equation,
    UnsupportedStep,
    check_step,
    parse_step,
    solved_variable,
)
from app.domains.papers import service
from app.domains.teacher.recording_service import as_utc

logger = logging.getLogger("app.papers.marking")

MAX_MARKED_LINES = 30

M_DESCRIPTIONS = {
    "combine": "Combine or scale the equations correctly so an unknown can be eliminated "
    "(may be implied by later correct work)",
    "eliminate": "Eliminate one unknown to get a correct equation in the other",
    "substitute": "Substitute back to get a correct equation in the other unknown",
}


@dataclass
class _Checked:
    index: int
    text: str
    verdict: str
    feedback: str | None
    equations: list[Equation] = field(default_factory=list)


def original_equations(question: QuestionWithReference) -> list[Equation] | None:
    """The question's given equations, read from `prompt_latex` (None if they can't be read)."""
    source = question.prompt_latex or ""
    parts = [p.strip() for p in re.split(r",|\\quad|\\\\", source) if p.strip()]
    equations: list[Equation] = []
    try:
        for part in parts:
            equations.extend(parse_step(part, question.answer_variables))
    except UnsupportedStep:
        return None
    return equations or None


def _scheme(max_marks: int, variables: list[str]) -> list[tuple[str, str, str]]:
    """(code, category, kind) per mark. kind: an M kind, or an unknown's name, or '*' (all)."""
    if max_marks < len(variables):
        return [("A1", "A", "*")] + [("M1", "M", "eliminate")] * (max_marks - 1)
    m_count = max_marks - len(variables)
    kinds = {0: [], 1: ["eliminate"], 2: ["combine", "eliminate"]}.get(
        m_count, ["combine", "eliminate"] + ["substitute"] * (m_count - 2)
    )
    return [("M1", "M", k) for k in kinds] + [("A1", "A", v) for v in variables]


def _check(texts: list[str], question: QuestionWithReference) -> list[_Checked]:
    lines = []
    for index, text in enumerate(texts[:MAX_MARKED_LINES]):
        outcome = check_step(text, question.answer_variables, question.reference)
        lines.append(_Checked(index, text, outcome.verdict, outcome.feedback, outcome.equations))
    return lines


def mark_question(
    texts: list[str], question: QuestionWithReference, max_marks: int
) -> tuple[list[MarkPoint], list[MarkedStep], int, list[_Checked]]:
    """Score one question's working. Pure: the same lines always get the same marks."""
    variables = question.answer_variables
    lines = _check(texts, question)
    correct = [line for line in lines if line.verdict == "correct"]
    originals = original_equations(question)

    def first(predicate) -> int | None:
        return next(
            (line.index for line in correct if any(predicate(e) for e in line.equations)), None
        )

    def is_new_two_unknown(eq: Equation) -> bool:
        if len(eq.expr.free_symbols) < 2 or originals is None:
            return False
        # A restated (or rearranged) given equation isn't progress; a scaled one is.
        return not any(
            (eq.expr - o.expr).expand() == 0 or (eq.expr + o.expr).expand() == 0 for o in originals
        )

    def one_unknown(eq: Equation) -> bool:
        return len(eq.expr.free_symbols) == 1 and solved_variable(eq) is None

    eliminate_at = first(one_unknown)
    eliminated = None
    if eliminate_at is not None:
        eq = next(e for e in lines[eliminate_at].equations if one_unknown(e))
        eliminated = next(iter(eq.expr.free_symbols)).name
    substitute_at = first(
        lambda e: (
            one_unknown(e)
            and eliminated is not None
            and next(iter(e.expr.free_symbols)).name != eliminated
        )
    )
    combine_at = first(is_new_two_unknown)
    solved_at = {v: first(lambda e, v=v: solved_variable(e) == v) for v in variables}
    wrong_values = {
        v: next(
            (
                line
                for line in lines
                if line.verdict == "incorrect"
                and any(solved_variable(e) == v for e in line.equations)
            ),
            None,
        )
        for v in variables
    }

    points: list[MarkPoint] = []
    for code, category, kind in _scheme(max_marks, variables):
        if category == "M":
            at, note = (
                {"combine": combine_at, "eliminate": eliminate_at, "substitute": substitute_at}[
                    kind
                ],
                None,
            )
            if at is None and kind == "combine" and eliminate_at is not None:
                at, note = eliminate_at, "Implied by the correct elimination."
            if (
                at is None
                and kind == "substitute"
                and all(solved_at[v] is not None for v in variables)
            ):
                at, note = max(solved_at.values()), "Implied by both correct values."
            points.append(
                MarkPoint(
                    code=code,
                    category="M",
                    description=M_DESCRIPTIONS[kind],
                    awarded=at is not None,
                    step_index=at,
                    note=note if at is not None else "No correct line shows this step.",
                )
            )
    method = any(p.awarded for p in points)
    for code, category, kind in _scheme(max_marks, variables):
        if category != "A":
            continue
        names = variables if kind == "*" else [kind]
        values = ", ".join(f"{v} = {question.reference.final_answer[v]}" for v in names)
        reached = [solved_at[v] for v in names]
        at = max(reached) if all(r is not None for r in reached) else None
        note = None
        if at is None:
            wrong = next((wrong_values[v] for v in names if wrong_values[v] is not None), None)
            note = (
                f"Line {wrong.index + 1} gives a wrong value."
                if wrong
                else "The value isn't stated."
            )
        elif not method:
            note = "Correct, but no method is shown: accuracy marks depend on a method mark."
            at = None
        points.append(
            MarkPoint(
                code=code,
                category="A",
                description=f"Correct value: {values}",
                awarded=at is not None,
                step_index=at,
                note=note,
            )
        )
    earned: dict[int, list[str]] = {}
    for point in points:
        if point.awarded and point.step_index is not None:
            earned.setdefault(point.step_index, []).append(point.code)
    steps = [
        MarkedStep(
            index=line.index,
            text=line.text,
            verdict=line.verdict,  # type: ignore[arg-type]
            earned=earned.get(line.index, []),
            feedback=line.feedback if line.verdict != "correct" else None,
        )
        for line in lines
    ]
    return points, steps, sum(1 for p in points if p.awarded), lines


# --- Service -----------------------------------------------------------------------------------


def _working(db: Session, session: PaperSessionRow, pq: PaperQuestionRow):
    """(source, lines, unconfirmed) — typed answer first, else the latest handwriting check."""
    answer = (session.answers or {}).get(pq.id) or {}
    typed = [t.strip() for t in str(answer.get("text") or "").splitlines() if t.strip()]
    if typed:
        return "typed", typed, False
    latest = db.scalars(
        select(PaperAnalysisRow)
        .where(
            PaperAnalysisRow.session_id == session.id,
            PaperAnalysisRow.paper_question_id == pq.id,
            PaperAnalysisRow.source == "handwriting",
        )
        .order_by(PaperAnalysisRow.created_at.desc(), PaperAnalysisRow.id.desc())
    ).first()
    if latest is None or latest.status in ("empty", "recognition_unavailable"):
        return None, [], False
    if latest.status == "needs_confirmation":
        return "handwriting", [], True
    return "handwriting", [s["text"] for s in latest.result.get("steps") or []], False


def _question_marking(
    db: Session, session: PaperSessionRow, pq: PaperQuestionRow
) -> QuestionMarking:
    base = {"paper_question_id": pq.id, "question_number": pq.number, "max_marks": pq.marks}
    if pq.question_id is None:
        return QuestionMarking(
            **base,
            status="unsupported",
            review_reason="This question isn't linked to a checkable question, so a teacher "
            "marks it.",
            points=[],
            steps=[],
            worked_solution=[],
        )
    question = curriculum_service.get_question_with_reference(db, pq.question_id)
    worked = [
        WorkedStep(expression=s.expression, latex=s.latex, explanation=s.explanation)
        for s in question.reference.reference_steps
    ]
    source, texts, unconfirmed = _working(db, session, pq)
    if unconfirmed:
        points, _, _, _ = mark_question([], question, pq.marks)
        return QuestionMarking(
            **base,
            status="needs_review",
            provisional=0,
            review_reason="The handwriting reading wasn't confirmed, so it can't be marked.",
            source=source,
            points=points,
            steps=[],
            worked_solution=worked,
        )
    points, steps, score, lines = mark_question(texts, question, pq.marks)
    if not texts:
        return QuestionMarking(
            **base, status="blank", awarded=0, points=points, steps=[], worked_solution=worked
        )
    unread = [line for line in lines if line.verdict in ("uncertain", "unsupported")]
    if unread:
        first = unread[0]
        return QuestionMarking(
            **base,
            status="needs_review",
            provisional=score,
            review_reason=(
                f"Line {first.index + 1} ('{first.text}') couldn't be checked"
                + (f", and {len(unread) - 1} more" if len(unread) > 1 else "")
                + ", so a teacher should confirm the mark."
            ),
            source=source,
            points=points,
            steps=steps,
            worked_solution=worked,
        )
    return QuestionMarking(
        **base,
        status="marked",
        awarded=score,
        source=source,
        points=points,
        steps=steps,
        worked_solution=worked,
    )


def _contract(row: PaperMarkingRow) -> PaperMarking:
    return PaperMarking(
        marking_id=row.id,
        session_id=row.session_id,
        paper_id=row.paper_id,
        student_id=row.student_id,
        created_at=as_utc(row.created_at),
        **row.result,
    )


def mark_session(db: Session, session_id: str, body: RequestPaperMarking) -> PaperMarking:
    session = service.owned_session(db, session_id, body.student_id)
    paper = service.viewable(db, session.paper_id, None)
    if session.status != "submitted":
        raise AppError(
            409,
            "conflict",
            "Submit this attempt first: papers are marked after they are handed in.",
            {"reason": "not_submitted"},
        )
    questions = db.scalars(
        select(PaperQuestionRow)
        .where(PaperQuestionRow.paper_id == paper.id)
        .order_by(PaperQuestionRow.position)
    ).all()
    from app.domains.papers import assignment_service  # noqa: PLC0415 (circular)

    segment = assignment_service.segment_ids(db, session.id)
    if segment is not None:  # an assigned segment (E07) is marked on its own
        questions = [q for q in questions if q.id in segment]
    marked = [_question_marking(db, session, pq) for pq in questions]
    counted = [q for q in marked if q.status in ("marked", "blank")]
    result = PaperMarking(
        marking_id="pmk_pending",
        session_id=session.id,
        paper_id=paper.id,
        student_id=session.student_id,
        mode=session.mode,
        attempt=session.attempt,
        total_awarded=sum(q.awarded or 0 for q in counted),
        total_marked=sum(q.max_marks for q in counted),
        max_marks=sum(q.max_marks for q in marked),
        needs_review_count=sum(1 for q in marked if q.status in ("needs_review", "unsupported")),
        questions=marked,
        created_at=utcnow(),
    )
    row = PaperMarkingRow(
        id=new_id("pmk"),
        session_id=session.id,
        paper_id=paper.id,
        student_id=session.student_id,
        result=result.model_dump(
            mode="json",
            exclude={"marking_id", "session_id", "paper_id", "student_id", "created_at"},
        ),
        created_at=utcnow(),
    )
    db.add(row)
    db.commit()
    logger.info(
        "paper.marked session=%s awarded=%d/%d review=%d",
        session.id,
        result.total_awarded,
        result.total_marked,
        result.needs_review_count,
    )
    return _contract(row)


def latest_marking(db: Session, session_id: str, student_id: str) -> PaperMarking:
    service.owned_session(db, session_id, student_id)
    row = db.scalars(
        select(PaperMarkingRow)
        .where(PaperMarkingRow.session_id == session_id)
        .order_by(PaperMarkingRow.created_at.desc(), PaperMarkingRow.id.desc())
    ).first()
    if row is None:
        raise not_found("Marking", session_id)
    return _contract(row)

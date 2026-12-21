"""Practice attempts (P15), step checking (P13) and progressive hints (P14).

Rules enforced here (documented in docs/api-contracts.md):

* Steps, hints and completion require an `in_progress` attempt (else 409 `conflict`).
* `step_index` may repeat an earlier position (a corrected step) but may not skip ahead.
  Every submission is kept: wrong steps are the evidence teachers see.
* `is_final_answer` is true on the first correct step that, together with earlier correct
  steps, states a value for every answer variable (`x = 3` then `y = 1`, or `x = 3, y = 1`).
* Hint level = 1 + hints already given on the same ladder. A request naming an `incorrect`
  step uses that step's own ladder (repair hints). Every other request, including one naming
  a step that is not incorrect, uses the "next step" ladder, which restarts only when the
  student's working actually advances (a new reference step reached or a new unknown found).
  After level 3 the ladder returns 409. `exam` attempts get no hints (409).
* Completing an attempt linked to a practice assignment moves the assignment to
  `in_progress`, or `completed` once every assigned question has a completed attempt.
"""

from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.contracts.curriculum import QuestionWithReference
from app.contracts.practice import (
    MAX_HINT_LEVEL,
    Attempt,
    Hint,
    HintRequest,
    SaveAnnotationsRequest,
    StartAttemptRequest,
    StepCheckResult,
    SubmitStepRequest,
)
from app.core.errors import AppError, not_found
from app.db.base import new_id, utcnow
from app.db.models import (
    AttemptRow,
    AttemptStepRow,
    ConceptRow,
    HintRow,
    MisconceptionRow,
    RevisionAssignmentRow,
    StepDiagnosisRow,
)
from app.domains.learning import hint_generator, mappers, misconception_rules, step_checker
from app.domains.learning.curriculum_service import get_question_with_reference
from app.domains.learning.step_checker import Equation, UnsupportedStep

# Earlier correct steps the misconception rules may treat as the student's starting point.
MAX_DIAGNOSIS_WORKING_STEPS = 6
FEEDBACK_FINAL = "Correct. That completes the question."
FEEDBACK_SOLVED = "Correct. Now find {missing}."


def _conflict(message: str, **details: object) -> AppError:
    return AppError(409, "conflict", message, details or None)


def _bad_request(message: str, **details: object) -> AppError:
    return AppError(400, "bad_request", message, details or None)


def _get_attempt(db: Session, attempt_id: str) -> AttemptRow:
    row = db.get(AttemptRow, attempt_id)
    if row is None:
        raise not_found("Attempt", attempt_id)
    return row


def _require_in_progress(row: AttemptRow) -> None:
    if row.status != "in_progress":
        raise _conflict(
            f"Attempt '{row.id}' is {row.status}.", attempt_id=row.id, status=row.status
        )


def _touch(row: AttemptRow) -> None:
    row.updated_at = utcnow()


def _chronological(steps: list[AttemptStepRow]) -> list[AttemptStepRow]:
    return sorted(steps, key=lambda s: (s.submitted_at, s.step_index, s.id))


def _correct_equations(steps: list[AttemptStepRow], variables: list[str]) -> list[list[Equation]]:
    """Parsed equations of every correct step, in the given order."""
    parsed = []
    for s in steps:
        if s.verdict != "correct":
            continue
        try:
            parsed.append(step_checker.parse_step(s.expression, variables))
        except UnsupportedStep:  # cannot happen for a step that was checked correct
            continue
    return parsed


# --------------------------------------------------------------------------------------------
# Attempts
# --------------------------------------------------------------------------------------------
def _validate_assignment(db: Session, body: StartAttemptRequest) -> RevisionAssignmentRow | None:
    if body.assignment_id is None:
        return None
    asg = db.get(RevisionAssignmentRow, body.assignment_id)
    if asg is None:
        raise not_found("Assignment", body.assignment_id)
    if asg.student_id != body.student_id:
        raise _bad_request("This assignment belongs to a different student.", assignment_id=asg.id)
    target = asg.target or {}
    if target.get("type") != "practice" or body.question_id not in target.get("question_ids", []):
        raise _bad_request(
            "This question is not part of the assignment's practice target.",
            assignment_id=asg.id,
            question_id=body.question_id,
        )
    return asg


def start_attempt(db: Session, body: StartAttemptRequest) -> Attempt:
    mappers.get_user(db, body.student_id, "student")
    question = get_question_with_reference(db, body.question_id)
    asg = _validate_assignment(db, body)

    row = AttemptRow(
        id=new_id("att"),
        student_id=body.student_id,
        question_id=question.question_id,
        topic_id=question.topic_id,
        assignment_id=body.assignment_id,
        mode=body.mode,
        status="in_progress",
        annotations=[],
    )
    db.add(row)
    if asg is not None and asg.status == "assigned":
        asg.status = "in_progress"
    db.commit()
    return mappers.attempt(db, row)


def get_attempt(db: Session, attempt_id: str) -> Attempt:
    return mappers.attempt(db, _get_attempt(db, attempt_id))


def save_annotations(db: Session, attempt_id: str, body: SaveAnnotationsRequest) -> Attempt:
    row = _get_attempt(db, attempt_id)
    ids = [a.annotation_id for a in body.annotations]
    duplicates = sorted({i for i in ids if ids.count(i) > 1})
    if duplicates:
        raise AppError(
            422,
            "validation_error",
            "Annotation IDs must be unique within an attempt.",
            {"duplicate_annotation_ids": duplicates},
        )
    row.annotations = [a.model_dump(mode="json") for a in body.annotations]
    _touch(row)
    db.commit()
    return mappers.attempt(db, row)


# --------------------------------------------------------------------------------------------
# Step checking (P13)
# --------------------------------------------------------------------------------------------
def submit_step(db: Session, attempt_id: str, body: SubmitStepRequest) -> StepCheckResult:
    row = _get_attempt(db, attempt_id)
    _require_in_progress(row)
    steps = mappers.attempt_steps(db, attempt_id)
    next_index = max((s.step_index for s in steps), default=-1) + 1
    if body.step_index > next_index:
        raise _conflict(
            f"step_index {body.step_index} skips ahead; the next step is {next_index}.",
            expected_max_step_index=next_index,
        )

    question = get_question_with_reference(db, row.question_id)
    variables = question.answer_variables
    outcome = step_checker.check_step(body.expression, variables, question.reference)

    is_final = False
    feedback = outcome.feedback
    already_final = any(s.is_final_answer for s in steps)
    if outcome.verdict == "correct" and not already_final:
        newly_solved = step_checker.solved_variables(outcome.equations)
        solved = newly_solved.union(
            *(step_checker.solved_variables(eqs) for eqs in _correct_equations(steps, variables))
        )
        missing = [v for v in variables if v not in solved]
        if newly_solved and not missing:
            is_final, feedback = True, FEEDBACK_FINAL
        elif newly_solved:
            feedback = FEEDBACK_SOLVED.format(missing=" and ".join(missing))

    now = utcnow()
    step = AttemptStepRow(
        id=new_id("step"),
        attempt_id=row.id,
        step_index=body.step_index,
        expression=body.expression,
        input_format=body.input_format,
        latex=body.latex,
        verdict=outcome.verdict,
        is_final_answer=is_final,
        confidence=outcome.confidence,
        misconception_id=outcome.misconception_id,
        misconception_confidence=outcome.misconception_confidence,
        feedback=feedback,
        method=outcome.method,
        submitted_at=now,
        checked_at=now,
    )
    db.add(step)
    step_diagnosis = None
    if outcome.verdict == "incorrect":
        found = _diagnose(outcome, steps, question)
        step_diagnosis = _diagnosis_row(db, step, found, question.topic_id)
        db.add(step_diagnosis)
    _touch(row)
    db.commit()
    result = mappers.step_result(
        step, mappers.misconceptions_by_id(db, [step.misconception_id]), step_diagnosis
    )
    assert result is not None  # every column the result needs was just written
    return result


def _diagnose(
    outcome: step_checker.CheckOutcome,
    steps: list[AttemptStepRow],
    question: QuestionWithReference,
) -> misconception_rules.Diagnosis:
    """A05: explain an incorrect step from the question's equations and earlier correct work."""
    variables = question.answer_variables
    if outcome.misconception_id is not None:  # the checker matched a seeded known mistake
        example = next(
            m.example_step
            for m in question.reference.known_mistakes
            if m.misconception_id == outcome.misconception_id
        )
        return misconception_rules.from_known_mistake(outcome.misconception_id, example)
    solution = step_checker.solution_values(question.reference)
    wrong = [eq for eq in outcome.equations if not step_checker.holds_at(eq.expr, solution)]
    working: list[tuple[str, list[Equation]]] = [
        (text, step_checker.parse_step(text, variables))
        for text in question.reference.given_equations
    ]
    correct = [s for s in _chronological(steps) if s.verdict == "correct"]
    for s in correct[-MAX_DIAGNOSIS_WORKING_STEPS:]:
        working.extend((s.expression, eqs) for eqs in _correct_equations([s], variables))
    return misconception_rules.diagnose(wrong, working, variables)


def _diagnosis_row(
    db: Session,
    step: AttemptStepRow,
    found: misconception_rules.Diagnosis,
    topic_id: str,
) -> StepDiagnosisRow:
    if step.misconception_id is None and found.misconception_id is not None:
        step.misconception_id = found.misconception_id
        step.misconception_confidence = found.confidence
    misconception = (
        db.get(MisconceptionRow, step.misconception_id) if step.misconception_id else None
    )
    return StepDiagnosisRow(
        step_id=step.id,
        category=found.category,
        rule=found.rule_id,
        source_expressions=list(found.sources),
        prerequisite_gap=misconception is not None and misconception.topic_id != topic_id,
        candidate_misconception_ids=list(found.candidate_misconception_ids),
        deferred_reason=found.deferred_reason,
        model_version=found.model_version,
    )


# --------------------------------------------------------------------------------------------
# Hints (P14)
# --------------------------------------------------------------------------------------------
def _last_advance(steps: list[AttemptStepRow], question: QuestionWithReference) -> datetime | None:
    """When the student's working last moved forward: a correct step that reached a further
    reference step or stated a new unknown. Re-stating known facts does not count."""
    variables = question.answer_variables
    reference_count = len(question.reference.reference_steps)
    equations: list[Equation] = []
    state: tuple[int, frozenset[str]] = (0, frozenset())
    advanced_at = None
    for s in _chronological(steps):
        parsed = _correct_equations([s], variables)
        if not parsed:
            continue
        equations.extend(parsed[0])
        upcoming = hint_generator.next_reference_step(question.reference, variables, equations)
        reached = reference_count if upcoming is None else upcoming.index
        new_state = (reached, frozenset(step_checker.solved_variables(equations)))
        if new_state[0] > state[0] or not new_state[1] <= state[1]:
            advanced_at = s.submitted_at
        state = (max(state[0], new_state[0]), state[1] | new_state[1])
    return advanced_at


def _hint_level(
    db: Session,
    attempt_id: str,
    repair_step_id: str | None,
    steps: list[AttemptStepRow],
    question: QuestionWithReference,
) -> int:
    query = select(func.count()).select_from(HintRow).where(HintRow.attempt_id == attempt_id)
    if repair_step_id is not None:
        query = query.where(HintRow.step_id == repair_step_id)
    else:
        query = query.where(HintRow.step_id.is_(None))
        advanced_at = _last_advance(steps, question)
        if advanced_at is not None:
            # >=: a hint requested right after the step can share its clock tick.
            query = query.where(HintRow.created_at >= advanced_at)
    return db.scalar(query) + 1


def _repair_context(
    db: Session, step: AttemptStepRow, question: QuestionWithReference
) -> hint_generator.RepairContext:
    misconception = (
        db.get(MisconceptionRow, step.misconception_id) if step.misconception_id else None
    )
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
    return hint_generator.RepairContext(
        misconception_id=misconception.id if misconception else None,
        concept_description=concept.description if concept else None,
        mistake_explanation=mistake.explanation if mistake else None,
    )


def request_hint(db: Session, attempt_id: str, body: HintRequest) -> Hint:
    row = _get_attempt(db, attempt_id)
    _require_in_progress(row)
    if row.mode == "exam":
        raise _conflict("Hints are not available in exam mode.", attempt_id=row.id)

    steps = mappers.attempt_steps(db, attempt_id)
    target = None
    if body.step_id is not None:
        target = next((s for s in steps if s.id == body.step_id), None)
        if target is None:
            raise not_found("Step", body.step_id)

    # Only an incorrect step gets its own (repair) ladder; anything else is a next-step hint.
    repair_target = target if target is not None and target.verdict == "incorrect" else None
    repair_step_id = repair_target.id if repair_target is not None else None
    question = get_question_with_reference(db, row.question_id)
    level = _hint_level(db, attempt_id, repair_step_id, steps, question)
    if level > MAX_HINT_LEVEL:
        raise _conflict(
            "All hints for this step have been used.",
            max_hint_level=MAX_HINT_LEVEL,
            step_id=repair_step_id,
        )

    variables = question.answer_variables
    correct = _correct_equations(steps, variables)
    flat_correct = [eq for eqs in correct for eq in eqs]
    ctx = hint_generator.HintContext(
        level=level,
        variables=variables,
        final_answer=question.reference.final_answer,
        solved=step_checker.solved_variables(flat_correct),
        next_step=hint_generator.next_reference_step(question.reference, variables, flat_correct),
        repair=_repair_context(db, repair_target, question) if repair_target else None,
    )
    generated = hint_generator.build_hint(ctx)

    hint = HintRow(
        id=new_id("hint"),
        attempt_id=row.id,
        step_id=repair_step_id,
        hint_level=level,
        text=generated.text,
        misconception_id=generated.misconception_id,
        reveals_answer=generated.reveals_answer,
        created_at=utcnow(),
    )
    db.add(hint)
    _touch(row)
    db.commit()
    return mappers.hint(hint)


# --------------------------------------------------------------------------------------------
# Completion (P15)
# --------------------------------------------------------------------------------------------
def _tag_incomplete_solution(steps: list[AttemptStepRow], question: QuestionWithReference) -> None:
    """A student who stops early leaves a *valid* last step that a known mistake describes
    (e.g. `x = 3` for "stops after one unknown"). Record it on that step as evidence."""
    variables = question.answer_variables
    if any(s.is_final_answer for s in steps):
        return
    correct = [s for s in _chronological(steps) if s.verdict == "correct"]
    if not correct or correct[-1].misconception_id is not None:
        return
    last = correct[-1]
    try:
        equations = step_checker.parse_step(last.expression, variables)
    except UnsupportedStep:
        return
    solution = step_checker.solution_values(question.reference)
    valid_mistakes = [
        m
        for m in question.reference.known_mistakes
        if step_checker.is_valid_example(m.example_step, variables, solution)
    ]
    mistake = step_checker.match_known_mistake(equations, valid_mistakes, variables)
    if mistake is not None:
        last.misconception_id = mistake.misconception_id
        last.misconception_confidence = step_checker.MISCONCEPTION_MATCH_CONFIDENCE


def _sync_assignment(db: Session, row: AttemptRow) -> None:
    if row.assignment_id is None:
        return
    asg = db.get(RevisionAssignmentRow, row.assignment_id)
    if asg is None or asg.status == "completed":
        return
    question_ids = set((asg.target or {}).get("question_ids", []))
    done = set(
        db.scalars(
            select(AttemptRow.question_id).where(
                AttemptRow.assignment_id == asg.id, AttemptRow.status == "completed"
            )
        ).all()
    )
    asg.status = "completed" if question_ids and question_ids <= done else "in_progress"


def complete_attempt(db: Session, attempt_id: str) -> Attempt:
    row = _get_attempt(db, attempt_id)
    _require_in_progress(row)
    question = get_question_with_reference(db, row.question_id)
    _tag_incomplete_solution(mappers.attempt_steps(db, attempt_id), question)

    now = utcnow()
    row.status = "completed"
    row.completed_at = now
    row.updated_at = now
    db.flush()  # the assignment check below queries completed attempts
    _sync_assignment(db, row)
    db.commit()
    return mappers.attempt(db, row)

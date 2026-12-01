"""Row -> contract mapping and lookups shared by the practice and progress services."""

from collections.abc import Iterable
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.contracts.common import UserSummary
from app.contracts.learning import AssignmentTarget, RevisionAssignment
from app.contracts.practice import (
    Annotation,
    Attempt,
    AttemptStep,
    Hint,
    MisconceptionMatch,
    StepCheckResult,
    StepDiagnosis,
)
from app.core.errors import not_found
from app.db.models import (
    AttemptRow,
    AttemptStepRow,
    HintRow,
    MisconceptionRow,
    RevisionAssignmentRow,
    StepDiagnosisRow,
    TopicRow,
    UserRow,
)


def as_utc(value: datetime) -> datetime:
    """SQLite drops tzinfo on read; every stored timestamp is UTC."""
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def as_utc_or_none(value: datetime | None) -> datetime | None:
    return None if value is None else as_utc(value)


def get_user(db: Session, user_id: str, role: str) -> UserRow:
    user = db.get(UserRow, user_id)
    if user is None or user.role != role:
        raise not_found(role.capitalize(), user_id)
    return user


def get_topic(db: Session, topic_id: str) -> TopicRow:
    topic = db.get(TopicRow, topic_id)
    if topic is None:
        raise not_found("Topic", topic_id)
    return topic


def user_summary(row: UserRow) -> UserSummary:
    return UserSummary(user_id=row.id, role=row.role, display_name=row.display_name)


def misconceptions_by_id(db: Session, ids: Iterable[str | None]) -> dict[str, MisconceptionRow]:
    wanted = {i for i in ids if i}
    if not wanted:
        return {}
    rows = db.scalars(select(MisconceptionRow).where(MisconceptionRow.id.in_(wanted))).all()
    return {r.id: r for r in rows}


# --- Practice ---
def diagnoses_by_step(db: Session, step_ids: Iterable[str]) -> dict[str, StepDiagnosisRow]:
    wanted = set(step_ids)
    if not wanted:
        return {}
    rows = db.scalars(select(StepDiagnosisRow).where(StepDiagnosisRow.step_id.in_(wanted))).all()
    return {r.step_id: r for r in rows}


def diagnosis(row: StepDiagnosisRow) -> StepDiagnosis:
    return StepDiagnosis(
        category=row.category,
        rule=row.rule,
        source_expressions=row.source_expressions or [],
        prerequisite_gap=row.prerequisite_gap,
        candidate_misconception_ids=row.candidate_misconception_ids or [],
        deferred_reason=row.deferred_reason,
        model_version=row.model_version,
    )


def step_result(
    row: AttemptStepRow,
    misconceptions: dict[str, MisconceptionRow],
    step_diagnosis: StepDiagnosisRow | None = None,
) -> StepCheckResult | None:
    if row.verdict is None or row.checked_at is None or row.method is None:
        return None
    match = None
    if row.misconception_id and row.misconception_id in misconceptions:
        match = MisconceptionMatch(
            misconception_id=row.misconception_id,
            label=misconceptions[row.misconception_id].label,
            confidence=row.misconception_confidence or 0.0,
        )
    return StepCheckResult(
        attempt_id=row.attempt_id,
        step_id=row.id,
        step_index=row.step_index,
        verdict=row.verdict,
        is_final_answer=row.is_final_answer,
        confidence=row.confidence,
        misconception=match,
        diagnosis=diagnosis(step_diagnosis) if step_diagnosis is not None else None,
        feedback=row.feedback,
        method=row.method,
        checked_at=as_utc(row.checked_at),
    )


def hint(row: HintRow) -> Hint:
    return Hint(
        hint_id=row.id,
        attempt_id=row.attempt_id,
        step_id=row.step_id,
        hint_level=row.hint_level,
        text=row.text,
        misconception_id=row.misconception_id,
        reveals_answer=row.reveals_answer,
        created_at=as_utc(row.created_at),
    )


def attempt_steps(db: Session, attempt_id: str) -> list[AttemptStepRow]:
    """Submission order: by position, resubmissions of a position after the original."""
    return list(
        db.scalars(
            select(AttemptStepRow)
            .where(AttemptStepRow.attempt_id == attempt_id)
            .order_by(AttemptStepRow.step_index, AttemptStepRow.submitted_at)
        ).all()
    )


def attempt_hints(db: Session, attempt_id: str) -> list[HintRow]:
    return list(
        db.scalars(
            select(HintRow)
            .where(HintRow.attempt_id == attempt_id)
            .order_by(HintRow.created_at, HintRow.hint_level)
        ).all()
    )


def attempt(db: Session, row: AttemptRow) -> Attempt:
    steps = attempt_steps(db, row.id)
    misconceptions = misconceptions_by_id(db, (s.misconception_id for s in steps))
    diagnoses = diagnoses_by_step(db, (s.id for s in steps))
    return Attempt(
        attempt_id=row.id,
        student_id=row.student_id,
        question_id=row.question_id,
        topic_id=row.topic_id,
        assignment_id=row.assignment_id,
        mode=row.mode,
        status=row.status,
        steps=[
            AttemptStep(
                step_id=s.id,
                step_index=s.step_index,
                expression=s.expression,
                input_format=s.input_format,
                latex=s.latex,
                result=step_result(s, misconceptions, diagnoses.get(s.id)),
                submitted_at=as_utc(s.submitted_at),
            )
            for s in steps
        ],
        hints=[hint(h) for h in attempt_hints(db, row.id)],
        annotations=[Annotation.model_validate(a) for a in row.annotations or []],
        started_at=as_utc(row.created_at),
        updated_at=as_utc(row.updated_at),
        completed_at=as_utc_or_none(row.completed_at),
    )


# --- Assignments ---
def assignment(row: RevisionAssignmentRow) -> RevisionAssignment:
    return RevisionAssignment(
        assignment_id=row.id,
        teacher_id=row.teacher_id,
        class_id=row.class_id,
        student_id=row.student_id,
        topic_id=row.topic_id,
        target=AssignmentTarget.model_validate(row.target),
        focus_misconception_id=row.focus_misconception_id,
        note=row.note,
        status=row.status,
        created_at=as_utc(row.created_at),
        updated_at=as_utc(row.updated_at),
    )

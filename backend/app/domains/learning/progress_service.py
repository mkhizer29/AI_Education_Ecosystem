"""Shared learning intelligence (P15): attempt history, misconception evidence, class insights
and revision assignments. Every aggregate is computed from stored attempts/steps/hints with a
fixed number of queries (no per-attempt queries).
"""

from collections import defaultdict
from collections.abc import Sequence

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.contracts.learning import (
    AttemptSummary,
    ClassMisconceptionSummary,
    ClassRoster,
    ClassTopicInsights,
    CreateRevisionAssignmentRequest,
    MasteryEstimate,
    MisconceptionEvidence,
    RevisionAssignment,
    RevisionAssignmentList,
    StepEvidence,
    StudentAttemptHistory,
    StudentTopicEvidence,
    UpdateAssignmentStatusRequest,
)
from app.core.errors import AppError, not_found
from app.db.base import new_id, utcnow
from app.db.models import (
    AttemptRow,
    AttemptStepRow,
    ClassRow,
    EnrollmentRow,
    HintRow,
    LessonRow,
    MisconceptionRow,
    QuestionRow,
    RevisionAssignmentRow,
    TopicRow,
    UserRow,
)
from app.domains.learning import mappers
from app.domains.tutor import signals as tutor_signals

MAX_EVIDENCE_EXAMPLES = 3
_STATUS_ORDER = {"assigned": 0, "in_progress": 1, "completed": 2}


def _bad_request(message: str, **details: object) -> AppError:
    return AppError(400, "bad_request", message, details or None)


def _get_topic(db: Session, topic_id: str) -> TopicRow:
    topic = db.get(TopicRow, topic_id)
    if topic is None:
        raise not_found("Topic", topic_id)
    return topic


def _get_class(db: Session, class_id: str) -> ClassRow:
    cls = db.get(ClassRow, class_id)
    if cls is None:
        raise not_found("Class", class_id)
    return cls


def _enrolled_students(db: Session, class_id: str) -> list[UserRow]:
    return list(
        db.scalars(
            select(UserRow)
            .join(EnrollmentRow, EnrollmentRow.student_id == UserRow.id)
            .where(EnrollmentRow.class_id == class_id)
            .order_by(UserRow.display_name, UserRow.id)
        ).all()
    )


def _attempts(db: Session, student_ids: Sequence[str], topic_id: str | None) -> list[AttemptRow]:
    query = select(AttemptRow).where(AttemptRow.student_id.in_(student_ids))
    if topic_id is not None:
        query = query.where(AttemptRow.topic_id == topic_id)
    return list(db.scalars(query.order_by(AttemptRow.created_at.desc(), AttemptRow.id)).all())


def _steps_by_attempt(db: Session, attempt_ids: list[str]) -> dict[str, list[AttemptStepRow]]:
    grouped: dict[str, list[AttemptStepRow]] = defaultdict(list)
    if attempt_ids:
        rows = db.scalars(
            select(AttemptStepRow)
            .where(AttemptStepRow.attempt_id.in_(attempt_ids))
            .order_by(AttemptStepRow.step_index, AttemptStepRow.submitted_at)
        ).all()
        for r in rows:
            grouped[r.attempt_id].append(r)
    return grouped


def _hints_by_attempt(db: Session, attempt_ids: list[str]) -> dict[str, list[HintRow]]:
    grouped: dict[str, list[HintRow]] = defaultdict(list)
    if attempt_ids:
        for r in db.scalars(select(HintRow).where(HintRow.attempt_id.in_(attempt_ids))).all():
            grouped[r.attempt_id].append(r)
    return grouped


def _distinct(values: list[str | None]) -> list[str]:
    return list(dict.fromkeys(v for v in values if v))


# --------------------------------------------------------------------------------------------
# Students
# --------------------------------------------------------------------------------------------
def get_student_attempts(
    db: Session, student_id: str, topic_id: str | None
) -> StudentAttemptHistory:
    mappers.get_user(db, student_id, "student")
    if topic_id is not None:
        _get_topic(db, topic_id)
    attempts = _attempts(db, [student_id], topic_id)
    ids = [a.id for a in attempts]
    steps, hints = _steps_by_attempt(db, ids), _hints_by_attempt(db, ids)
    return StudentAttemptHistory(
        student_id=student_id,
        topic_id=topic_id,
        attempts=[
            AttemptSummary(
                attempt_id=a.id,
                question_id=a.question_id,
                topic_id=a.topic_id,
                assignment_id=a.assignment_id,
                status=a.status,
                steps_submitted=len(steps[a.id]),
                incorrect_steps=sum(s.verdict == "incorrect" for s in steps[a.id]),
                hints_used=len(hints[a.id]),
                max_hint_level_used=max((h.hint_level for h in hints[a.id]), default=0),
                misconception_ids=_distinct([s.misconception_id for s in steps[a.id]]),
                started_at=mappers.as_utc(a.created_at),
                completed_at=mappers.as_utc_or_none(a.completed_at),
            )
            for a in attempts
        ],
    )


def _evidence_steps(steps: list[AttemptStepRow]) -> list[AttemptStepRow]:
    """Steps that carry a misconception, most recent first."""
    tagged = [s for s in steps if s.misconception_id]
    return sorted(tagged, key=lambda s: (s.submitted_at, s.id), reverse=True)


def get_student_topic_evidence(db: Session, student_id: str, topic_id: str) -> StudentTopicEvidence:
    mappers.get_user(db, student_id, "student")
    _get_topic(db, topic_id)
    attempts = _attempts(db, [student_id], topic_id)
    ids = [a.id for a in attempts]
    steps_by_attempt, hints = _steps_by_attempt(db, ids), _hints_by_attempt(db, ids)
    steps = [s for a in ids for s in steps_by_attempt[a]]

    grouped: dict[str, list[AttemptStepRow]] = defaultdict(list)
    for s in _evidence_steps(steps):
        grouped[s.misconception_id].append(s)
    # Adaptive-tutor answers diagnosed with a misconception count as evidence too.
    tutor_rows = defaultdict(list)
    for e in tutor_signals.misconception_events(db, [student_id], topic_id):
        tutor_rows[e.misconception_id].append(e)
    info = mappers.misconceptions_by_id(db, set(grouped) | set(tutor_rows))
    misconceptions = []
    for mid in set(grouped) | set(tutor_rows):
        if mid not in info:
            continue
        rows, tutored = grouped.get(mid, []), tutor_rows.get(mid, [])
        seen = [mappers.as_utc(r.submitted_at) for r in rows[:1]]
        seen += [mappers.as_utc(e.created_at) for e in tutored[:1]]
        misconceptions.append(
            MisconceptionEvidence(
                misconception_id=mid,
                label=info[mid].label,
                concept_id=info[mid].concept_id,
                occurrences=len(rows) + len(tutored),
                tutor_occurrences=len(tutored),
                last_seen_at=max(seen),
                examples=[
                    StepEvidence(attempt_id=r.attempt_id, step_id=r.id, expression=r.expression)
                    for r in rows[:MAX_EVIDENCE_EXAMPLES]
                ],
            )
        )
    misconceptions.sort(key=lambda m: (-m.occurrences, m.misconception_id))
    estimate = tutor_signals.mastery_estimate(db, student_id, topic_id)
    return StudentTopicEvidence(
        student_id=student_id,
        topic_id=topic_id,
        attempts_count=len(attempts),
        correct_steps=sum(s.verdict == "correct" for s in steps),
        incorrect_steps=sum(s.verdict == "incorrect" for s in steps),
        hints_used=sum(len(hints[a]) for a in ids),
        misconceptions=misconceptions,
        mastery=MasteryEstimate(value=estimate[0], method="bkt_tutor", evidence_count=estimate[1])
        if estimate
        else None,
        generated_at=utcnow(),
    )


# --------------------------------------------------------------------------------------------
# Classes
# --------------------------------------------------------------------------------------------
def get_class(db: Session, class_id: str) -> ClassRoster:
    cls = _get_class(db, class_id)
    return ClassRoster(
        class_id=cls.id,
        teacher_id=cls.teacher_id,
        name=cls.name,
        students=[mappers.user_summary(u) for u in _enrolled_students(db, class_id)],
    )


def get_class_topic_insights(db: Session, class_id: str, topic_id: str) -> ClassTopicInsights:
    _get_class(db, class_id)
    _get_topic(db, topic_id)
    student_ids = [u.id for u in _enrolled_students(db, class_id)]
    attempts = _attempts(db, student_ids, topic_id) if student_ids else []
    student_of = {a.id: a.student_id for a in attempts}
    steps_by_attempt = _steps_by_attempt(db, list(student_of))
    steps = [s for rows in steps_by_attempt.values() for s in rows]

    grouped: dict[str, list[AttemptStepRow]] = defaultdict(list)
    for s in _evidence_steps(steps):
        grouped[s.misconception_id].append(s)
    tutor_events = tutor_signals.misconception_events(db, student_ids, topic_id)
    tutor_rows = defaultdict(list)
    for e in tutor_events:
        tutor_rows[e.misconception_id].append(e)
    info = mappers.misconceptions_by_id(db, set(grouped) | set(tutor_rows))
    summaries = []
    for mid in set(grouped) | set(tutor_rows):
        if mid not in info:
            continue
        rows, tutored = grouped.get(mid, []), tutor_rows.get(mid, [])
        summaries.append(
            ClassMisconceptionSummary(
                misconception_id=mid,
                label=info[mid].label,
                concept_id=info[mid].concept_id,
                affected_student_ids=sorted(
                    {student_of[r.attempt_id] for r in rows} | {e.student_id for e in tutored}
                ),
                occurrences=len(rows) + len(tutored),
                tutor_occurrences=len(tutored),
                example=StepEvidence(
                    attempt_id=rows[0].attempt_id, step_id=rows[0].id, expression=rows[0].expression
                )
                if rows
                else None,
            )
        )
    summaries.sort(key=lambda m: (-len(m.affected_student_ids), -m.occurrences, m.misconception_id))
    return ClassTopicInsights(
        class_id=class_id,
        topic_id=topic_id,
        student_count=len(student_ids),
        students_with_attempts=len(set(student_of.values())),
        students_with_tutor_activity=tutor_signals.active_students(db, student_ids, topic_id),
        misconceptions=summaries,
        generated_at=utcnow(),
    )


# --------------------------------------------------------------------------------------------
# Revision assignments
# --------------------------------------------------------------------------------------------
def _validate_target(db: Session, body: CreateRevisionAssignmentRequest) -> None:
    target = body.target
    if target.type == "practice":
        if not target.question_ids or target.lesson_id is not None:
            raise _bad_request("A practice target needs question_ids and no lesson_id.")
        found = {
            q.id: q.topic_id
            for q in db.scalars(
                select(QuestionRow).where(QuestionRow.id.in_(target.question_ids))
            ).all()
        }
        missing = [q for q in target.question_ids if q not in found]
        if missing:
            raise not_found("Question", missing[0])
        off_topic = [q for q, t in found.items() if t != body.topic_id]
        if off_topic:
            raise _bad_request(
                "Questions must belong to the assignment's topic.", question_ids=off_topic
            )
    else:
        if target.lesson_id is None or target.question_ids:
            raise _bad_request("A lesson target needs a lesson_id and no question_ids.")
        lesson = db.get(LessonRow, target.lesson_id)
        if lesson is None:
            raise not_found("Lesson", target.lesson_id)
        if lesson.topic_id != body.topic_id:
            raise _bad_request("The lesson must belong to the assignment's topic.")


def create_assignments(
    db: Session, body: CreateRevisionAssignmentRequest
) -> RevisionAssignmentList:
    mappers.get_user(db, body.teacher_id, "teacher")
    cls = _get_class(db, body.class_id)
    if cls.teacher_id != body.teacher_id:
        raise _bad_request(
            "Teachers can only assign revision to their own classes.", class_id=cls.id
        )
    _get_topic(db, body.topic_id)
    if body.focus_misconception_id is not None:
        misconception = db.get(MisconceptionRow, body.focus_misconception_id)
        if misconception is None:
            raise not_found("Misconception", body.focus_misconception_id)
        if misconception.topic_id != body.topic_id:
            raise _bad_request("The focus misconception must belong to the assignment's topic.")
    _validate_target(db, body)

    student_ids = list(dict.fromkeys(body.student_ids))
    enrolled = {u.id for u in _enrolled_students(db, body.class_id)}
    not_enrolled = [s for s in student_ids if s not in enrolled]
    if not_enrolled:
        raise _bad_request("Every student must be enrolled in the class.", student_ids=not_enrolled)

    now = utcnow()
    rows = [
        RevisionAssignmentRow(
            id=new_id("asg"),
            teacher_id=body.teacher_id,
            class_id=body.class_id,
            student_id=student_id,
            topic_id=body.topic_id,
            target=body.target.model_dump(mode="json"),
            focus_misconception_id=body.focus_misconception_id,
            note=body.note,
            status="assigned",
            created_at=now,
            updated_at=now,
        )
        for student_id in student_ids
    ]
    db.add_all(rows)
    db.commit()
    return RevisionAssignmentList(assignments=[mappers.assignment(r) for r in rows])


def list_assignments(
    db: Session,
    student_id: str | None,
    teacher_id: str | None,
    class_id: str | None,
) -> RevisionAssignmentList:
    if student_id is None and teacher_id is None and class_id is None:
        raise _bad_request("Filter by at least one of student_id, teacher_id or class_id.")
    query = select(RevisionAssignmentRow)
    if student_id is not None:
        query = query.where(RevisionAssignmentRow.student_id == student_id)
    if teacher_id is not None:
        query = query.where(RevisionAssignmentRow.teacher_id == teacher_id)
    if class_id is not None:
        query = query.where(RevisionAssignmentRow.class_id == class_id)
    rows = db.scalars(
        query.order_by(RevisionAssignmentRow.created_at.desc(), RevisionAssignmentRow.id)
    ).all()
    return RevisionAssignmentList(assignments=[mappers.assignment(r) for r in rows])


def update_assignment(
    db: Session, assignment_id: str, body: UpdateAssignmentStatusRequest
) -> RevisionAssignment:
    row = db.get(RevisionAssignmentRow, assignment_id)
    if row is None:
        raise not_found("Assignment", assignment_id)
    if _STATUS_ORDER[body.status] < _STATUS_ORDER[row.status]:
        raise AppError(
            409,
            "conflict",
            f"Assignment status cannot move from '{row.status}' back to '{body.status}'.",
            {"status": row.status},
        )
    if body.status != row.status:
        row.status = body.status
        row.updated_at = utcnow()
        db.commit()
    return mappers.assignment(row)

"""Adaptive instructional decisions (A06): builds the learner state, runs the policy, logs it."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.contracts.learning import (
    DecisionConceptInput,
    DecisionInputs,
    DecisionMisconceptionInput,
    DecisionPastAction,
    InstructionalDecision,
    InstructionalDecisionList,
    NextActionRequest,
)
from app.db.base import new_id, utcnow
from app.db.models import (
    ConceptPrerequisiteRow,
    ConceptRow,
    InstructionalDecisionRow,
    LessonRow,
    QuestionRow,
)
from app.domains.learning import instruction_policy, mappers, mastery, mastery_service
from app.domains.learning.instruction_policy import (
    ActiveMisconception,
    ConceptState,
    LearnerState,
    PastDecision,
)
from app.domains.learning.progress_service import get_student_topic_evidence

QUESTIONS_PER_CHECK = 2


def _recent(db: Session, student_id: str, topic_id: str) -> list[InstructionalDecisionRow]:
    return list(
        db.scalars(
            select(InstructionalDecisionRow)
            .where(
                InstructionalDecisionRow.student_id == student_id,
                InstructionalDecisionRow.topic_id == topic_id,
            )
            .order_by(InstructionalDecisionRow.created_at.desc(), InstructionalDecisionRow.id)
            .limit(instruction_policy.RECENT_DECISIONS)
        ).all()
    )


def _next_topic(db: Session, topic_id: str) -> str | None:
    """A topic with a concept that builds on this topic's concepts (first by ID)."""
    own = select(ConceptRow.id).where(ConceptRow.topic_id == topic_id)
    return db.scalar(
        select(ConceptRow.topic_id)
        .join(ConceptPrerequisiteRow, ConceptPrerequisiteRow.concept_id == ConceptRow.id)
        .where(ConceptPrerequisiteRow.prerequisite_id.in_(own), ConceptRow.topic_id != topic_id)
        .order_by(ConceptRow.topic_id)
        .limit(1)
    )


def _content(db: Session, topic_ids: set[str]) -> tuple[dict[str, str], dict[str, tuple[str, ...]]]:
    """Per concept: the first lesson (by ID) teaching it and its first questions (seed order)."""
    lessons: dict[str, str] = {}
    for lesson in db.scalars(
        select(LessonRow).where(LessonRow.topic_id.in_(topic_ids)).order_by(LessonRow.id)
    ):
        for cid in lesson.concept_ids or []:
            lessons.setdefault(cid, lesson.id)
    questions: dict[str, list[str]] = {}
    for q in db.scalars(
        select(QuestionRow)
        .where(QuestionRow.topic_id.in_(topic_ids))
        .order_by(QuestionRow.topic_id, QuestionRow.position)
    ):
        for cid in q.concept_ids or []:
            questions.setdefault(cid, []).append(q.id)
    return lessons, {c: tuple(ids[:QUESTIONS_PER_CHECK]) for c, ids in questions.items()}


def _decision(row: InstructionalDecisionRow) -> InstructionalDecision:
    return InstructionalDecision(
        decision_id=row.id,
        student_id=row.student_id,
        topic_id=row.topic_id,
        session_id=row.session_id,
        action=row.action,
        rule=row.rule,
        reason=row.reason,
        concept_id=row.concept_id,
        misconception_id=row.misconception_id,
        lesson_id=row.lesson_id,
        question_ids=row.question_ids or [],
        next_topic_id=row.next_topic_id,
        inputs=DecisionInputs.model_validate(row.inputs),
        policy_version=row.policy_version,
        mastery_model_version=row.mastery_model_version,
        created_at=mappers.as_utc(row.created_at),
    )


def decide_next_action(
    db: Session, student_id: str, topic_id: str, body: NextActionRequest
) -> InstructionalDecision:
    current = mastery_service.get_topic_mastery(db, student_id, topic_id)  # validates both IDs
    status = {c.concept_id: c.status for c in current.concepts}
    evidence = get_student_topic_evidence(db, student_id, topic_id)
    active = [
        m
        for m in evidence.misconceptions
        if m.concept_id is not None and status.get(m.concept_id) != "mastered"
    ]
    recent = _recent(db, student_id, topic_id)
    lessons, questions = _content(db, {c.topic_id for c in current.concepts})
    state = LearnerState(
        topic_id=topic_id,
        concepts=tuple(
            ConceptState(
                c.concept_id,
                c.is_prerequisite,
                tuple(c.prerequisite_concept_ids),
                c.p_known,
                c.status,
                c.evidence_count,
            )
            for c in current.concepts
        ),
        misconceptions=tuple(
            ActiveMisconception(m.misconception_id, m.concept_id, m.occurrences) for m in active
        ),
        recent=tuple(PastDecision(r.action, r.concept_id) for r in recent),
        lesson_for_concept=lessons,
        questions_for_concept=questions,
        next_topic_id=_next_topic(db, topic_id),
    )
    chosen = instruction_policy.decide(state)

    inputs = DecisionInputs(
        concepts=[
            DecisionConceptInput(
                concept_id=c.concept_id,
                is_prerequisite=c.is_prerequisite,
                status=c.status,
                p_known=c.p_known,
                evidence_count=c.evidence_count,
            )
            for c in current.concepts
        ],
        active_misconceptions=[
            DecisionMisconceptionInput(
                misconception_id=m.misconception_id,
                concept_id=m.concept_id,
                occurrences=m.occurrences,
            )
            for m in active
        ],
        recent_actions=[
            DecisionPastAction(action=r.action, concept_id=r.concept_id) for r in recent
        ],
    )
    row = InstructionalDecisionRow(
        id=new_id("dec"),
        student_id=student_id,
        topic_id=topic_id,
        session_id=body.session_id,
        action=chosen.action,
        rule=chosen.rule,
        reason=chosen.reason,
        concept_id=chosen.concept_id,
        misconception_id=chosen.misconception_id,
        lesson_id=chosen.lesson_id,
        question_ids=list(chosen.question_ids),
        next_topic_id=chosen.next_topic_id,
        inputs=inputs.model_dump(mode="json"),
        policy_version=instruction_policy.POLICY_VERSION,
        mastery_model_version=mastery.MODEL_VERSION,
        created_at=utcnow(),
    )
    db.add(row)
    db.commit()
    return _decision(row)


def list_decisions(db: Session, student_id: str, topic_id: str) -> InstructionalDecisionList:
    mappers.get_user(db, student_id, "student")
    mappers.get_topic(db, topic_id)
    rows = db.scalars(
        select(InstructionalDecisionRow)
        .where(
            InstructionalDecisionRow.student_id == student_id,
            InstructionalDecisionRow.topic_id == topic_id,
        )
        .order_by(InstructionalDecisionRow.created_at.desc(), InstructionalDecisionRow.id)
    ).all()
    return InstructionalDecisionList(decisions=[_decision(r) for r in rows])

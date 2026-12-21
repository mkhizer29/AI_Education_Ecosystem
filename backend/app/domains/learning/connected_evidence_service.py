"""Connected teacher and student evidence (C02): joins on curriculum concept IDs.

Lesson side (read-only from the teacher domain's stored, contract-shaped JSON):
* P08 summary `topics_covered` that P08 already validated against a concept of the topic;
* P10 feedback observations, linked to a concept when they cite a transcript segment that a
  summary tied to that concept (the segment is the join key, so the link can be checked).

Student side (practice of the class's enrolled students in the topic and its prerequisite
topics): A05 misconceptions grouped by concept, repair hints about them, and A04 mastery.

Read-only; a fixed number of queries regardless of class size.
"""

import logging
from collections import defaultdict

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.contracts.learning import (
    ClassConceptEvidence,
    ConceptEvidenceLink,
    ConceptMisconceptionEvidence,
    CurriculumSource,
    LessonConceptEvidence,
    StepEvidence,
    StudentConceptMastery,
)
from app.contracts.teacher import LessonSummary, TeachingFeedback
from app.core.errors import AppError, not_found
from app.db.base import utcnow
from app.db.models import AttemptStepRow, ClassRow, RecordingRow
from app.domains.learning import curriculum_service, mappers, mastery, mastery_service
from app.domains.learning.progress_service import (
    attempts_for,
    enrolled_students,
    hints_by_attempt,
    steps_by_attempt,
)

logger = logging.getLogger("app.learning.c02")


def _authorize(db: Session, class_id: str, teacher_id: str) -> ClassRow:
    mappers.get_user(db, teacher_id, "teacher")
    cls = db.get(ClassRow, class_id)
    if cls is None:
        raise not_found("Class", class_id)
    if cls.teacher_id != teacher_id:
        raise AppError(
            403,
            "forbidden",
            "Teachers can only view evidence for their own classes.",
            {"class_id": class_id},
        )
    return cls


def _lesson_evidence(
    recordings: list[RecordingRow], concept_ids: set[str]
) -> tuple[dict[str, list[LessonConceptEvidence]], list[str]]:
    found: dict[str, list[LessonConceptEvidence]] = defaultdict(list)
    unlinked: list[str] = []
    for rec in recordings:
        try:
            summary = LessonSummary.model_validate(rec.summary) if rec.summary else None
            feedback = TeachingFeedback.model_validate(rec.feedback) if rec.feedback else None
        except ValidationError:  # one unreadable recording must not hide the rest
            logger.warning("Skipping recording %s: stored summary/feedback is invalid", rec.id)
            unlinked.append(rec.id)
            continue
        common = {
            "recording_id": rec.id,
            "recording_title": rec.title,
            "recorded_at": mappers.as_utc(rec.created_at),
        }
        concepts_of_segment: dict[str, set[str]] = defaultdict(set)
        for t in summary.topics_covered if summary else []:
            if t.concept_id not in concept_ids or not t.evidence:
                continue
            found[t.concept_id].append(
                LessonConceptEvidence(
                    **common,
                    source="lesson_summary",
                    text=t.label,
                    objective_id=t.objective_id,
                    evidence=t.evidence,
                )
            )
            for e in t.evidence:
                if e.segment_id:
                    concepts_of_segment[e.segment_id].add(t.concept_id)
        if not concepts_of_segment:
            unlinked.append(rec.id)
            continue
        for o in feedback.observations if feedback else []:
            linked = {
                c for e in o.evidence if e.segment_id for c in concepts_of_segment[e.segment_id]
            }
            for concept_id in sorted(linked):
                found[concept_id].append(
                    LessonConceptEvidence(
                        **common,
                        source="teaching_feedback",
                        text=o.text,
                        kind=o.kind,
                        objective_id=o.objective_id,
                        evidence=o.evidence,
                    )
                )
    return found, unlinked


def _misconception_evidence(
    db: Session, student_ids: list[str], topic_ids: set[str]
) -> dict[str, list[ConceptMisconceptionEvidence]]:
    """concept_id -> misconceptions seen in the class's practice, most widespread first."""
    attempts = (
        [a for t in sorted(topic_ids) for a in attempts_for(db, student_ids, t)]
        if student_ids
        else []
    )
    student_of = {a.id: a.student_id for a in attempts}
    steps = [s for rows in steps_by_attempt(db, list(student_of)).values() for s in rows]
    hints = [h for rows in hints_by_attempt(db, list(student_of)).values() for h in rows]

    grouped: dict[str, list[AttemptStepRow]] = defaultdict(list)
    for s in sorted(steps, key=lambda s: (s.submitted_at, s.id), reverse=True):
        if s.misconception_id:
            grouped[s.misconception_id].append(s)
    hint_counts: dict[str, int] = defaultdict(int)
    for h in hints:
        if h.misconception_id:
            hint_counts[h.misconception_id] += 1
    info = mappers.misconceptions_by_id(db, [*grouped, *hint_counts])

    found: dict[str, list[ConceptMisconceptionEvidence]] = defaultdict(list)
    for mid in sorted(set(grouped) | set(hint_counts)):
        row = info.get(mid)
        rows: list[AttemptStepRow] = grouped.get(mid, [])
        if row is None or row.concept_id is None or not rows:
            continue
        found[row.concept_id].append(
            ConceptMisconceptionEvidence(
                misconception_id=mid,
                label=row.label,
                affected_student_ids=sorted({student_of[r.attempt_id] for r in rows}),
                occurrences=len(rows),
                hint_requests=hint_counts[mid],
                example=StepEvidence(
                    attempt_id=rows[0].attempt_id, step_id=rows[0].id, expression=rows[0].expression
                ),
            )
        )
    for items in found.values():
        items.sort(key=lambda m: (-len(m.affected_student_ids), -m.occurrences, m.misconception_id))
    return found


def _coverage(lessons: list, misconceptions: list, students: list[StudentConceptMastery]) -> str:
    struggling = bool(misconceptions) or any(s.status == "needs_support" for s in students)
    if lessons:
        return "taught_students_struggling" if struggling else "taught"
    return "struggling_without_lesson_evidence" if struggling else "no_evidence"


def get_class_concept_evidence(
    db: Session, class_id: str, topic_id: str, teacher_id: str
) -> ClassConceptEvidence:
    _authorize(db, class_id, teacher_id)
    detail = curriculum_service.get_topic(db, topic_id)  # 404 for an unknown topic
    concept_rows = mastery_service.concepts_with_prerequisites(db, topic_id)
    concept_ids = [c.id for c in concept_rows]
    topic_ids = {c.topic_id for c in concept_rows} | {topic_id}
    student_ids = [u.id for u in enrolled_students(db, class_id)]

    recordings = list(
        db.scalars(
            select(RecordingRow)
            .where(
                RecordingRow.class_id == class_id,
                RecordingRow.topic_id.in_(topic_ids),
                RecordingRow.status == "ready",
            )
            .order_by(RecordingRow.created_at, RecordingRow.id)
        ).all()
    )
    lessons, unlinked = _lesson_evidence(recordings, set(concept_ids))
    misconceptions = _misconception_evidence(db, student_ids, topic_ids)
    traces = mastery_service.concept_traces(db, student_ids, concept_ids)

    links = []
    for concept in curriculum_service.concepts(db, concept_ids):
        cid = concept.concept_id
        students = [
            StudentConceptMastery(
                student_id=sid,
                status=traces[sid][cid].status,
                p_known=round(traces[sid][cid].p_known, 4),
                evidence_count=traces[sid][cid].evidence_count,
            )
            for sid in student_ids
        ]
        links.append(
            ConceptEvidenceLink(
                concept=concept,
                is_prerequisite=concept.topic_id != topic_id,
                coverage=_coverage(lessons[cid], misconceptions[cid], students),
                lesson_evidence=lessons[cid],
                misconceptions=misconceptions[cid],
                students=students,
            )
        )
    return ClassConceptEvidence(
        class_id=class_id,
        topic_id=topic_id,
        teacher_id=teacher_id,
        curriculum=CurriculumSource(
            board=detail.board, qualification=detail.qualification, subject=detail.subject
        ),
        concepts=links,
        recordings_considered=[r.id for r in recordings],
        recordings_without_concept_links=unlinked,
        mastery_model_version=mastery.MODEL_VERSION,
        generated_at=utcnow(),
    )

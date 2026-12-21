"""Mastery estimation and diagnostics (A04): loads attempt evidence, runs `mastery`.

Every read uses a fixed number of queries (no per-attempt or per-concept queries).
"""

from collections import defaultdict
from dataclasses import asdict

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.contracts.learning import (
    BktParameters,
    ConceptMastery,
    DiagnosticItem,
    DiagnosticPlan,
    MasteryEstimate,
    MasteryEvent,
    StudentTopicMastery,
)
from app.db.base import utcnow
from app.db.models import (
    AttemptRow,
    AttemptStepRow,
    ConceptPrerequisiteRow,
    ConceptRow,
    HintRow,
    QuestionRow,
)
from app.domains.learning import mappers, mastery
from app.domains.learning.curriculum_service import prerequisites_of

_DIFFICULTY_ORDER = {"easy": 0, "medium": 1, "hard": 2}


def concepts_with_prerequisites(db: Session, topic_id: str) -> list[ConceptRow]:
    """The topic's concepts, then their prerequisites transitively (breadth-first, no repeats).
    One query per prerequisite level; the graph is shallow and acyclic (seed-validated)."""
    own = db.scalars(
        select(ConceptRow).where(ConceptRow.topic_id == topic_id).order_by(ConceptRow.id)
    )
    ordered = list(own)
    seen = {c.id for c in ordered}
    frontier = list(seen)
    while frontier:
        edges = db.scalars(
            select(ConceptPrerequisiteRow)
            .where(ConceptPrerequisiteRow.concept_id.in_(frontier))
            .order_by(ConceptPrerequisiteRow.prerequisite_id)
        ).all()
        new = [e.prerequisite_id for e in edges if e.prerequisite_id not in seen]
        new = list(dict.fromkeys(new))
        seen.update(new)
        if new:
            rows = {r.id: r for r in db.scalars(select(ConceptRow).where(ConceptRow.id.in_(new)))}
            ordered.extend(rows[c] for c in new)
        frontier = new
    return ordered


def attempt_facts(db: Session, student_ids: list[str]) -> dict[str, list[mastery.AttemptFacts]]:
    """Evidence from all attempts of the given students (any topic: prerequisites live
    elsewhere), in a fixed number of queries however many students there are."""
    found: dict[str, list[mastery.AttemptFacts]] = {sid: [] for sid in student_ids}
    attempts = db.scalars(
        select(AttemptRow)
        .where(AttemptRow.student_id.in_(student_ids))
        .order_by(AttemptRow.created_at)
    ).all()
    ids = [a.id for a in attempts]
    if not ids:
        return found
    steps: dict[str, list[AttemptStepRow]] = defaultdict(list)
    for s in db.scalars(select(AttemptStepRow).where(AttemptStepRow.attempt_id.in_(ids))):
        steps[s.attempt_id].append(s)
    max_hint: dict[str, int] = defaultdict(int)
    for h in db.scalars(select(HintRow).where(HintRow.attempt_id.in_(ids))):
        max_hint[h.attempt_id] = max(max_hint[h.attempt_id], h.hint_level)
    question_concepts = {
        q.id: tuple(q.concept_ids or [])
        for q in db.scalars(
            select(QuestionRow).where(QuestionRow.id.in_({a.question_id for a in attempts}))
        )
    }
    concept_of = {
        m.id: m.concept_id
        for m in mappers.misconceptions_by_id(
            db, (s.misconception_id for rows in steps.values() for s in rows)
        ).values()
    }
    for a in attempts:
        found[a.student_id].append(
            mastery.AttemptFacts(
                attempt_id=a.id,
                question_concept_ids=question_concepts.get(a.question_id, ()),
                status=a.status,
                solved=any(s.is_final_answer for s in steps[a.id]),
                max_hint_level=max_hint[a.id],
                misconception_steps=tuple(
                    mastery.MisconceptionStep(
                        s.id,
                        s.misconception_id,
                        concept_of[s.misconception_id],
                        mappers.as_utc(s.submitted_at),
                    )
                    for s in steps[a.id]
                    if s.misconception_id and concept_of.get(s.misconception_id)
                ),
                started_at=mappers.as_utc(a.created_at),
                completed_at=mappers.as_utc_or_none(a.completed_at),
            )
        )
    return found


def concept_traces(
    db: Session, student_ids: list[str], concept_ids: list[str]
) -> dict[str, dict[str, mastery.ConceptTrace]]:
    """student -> concept -> trace, for a class view (fixed number of queries)."""
    facts = attempt_facts(db, student_ids)
    traces: dict[str, dict[str, mastery.ConceptTrace]] = {}
    for sid in student_ids:
        observed = mastery.observations(facts[sid])
        traces[sid] = {c: mastery.trace(c, observed.get(c, [])) for c in concept_ids}
    return traces


def _event(e: mastery.Event) -> MasteryEvent:
    o = e.observation
    return MasteryEvent(
        attempt_id=o.attempt_id,
        step_ids=list(o.step_ids),
        outcome="correct" if o.correct else "incorrect",
        reason=o.reason,
        misconception_id=o.misconception_id,
        p_before=round(e.p_before, 4),
        p_after=round(e.p_after, 4),
        observed_at=o.observed_at,
    )


def _overall(topic_id: str, concepts: list[ConceptMastery]) -> MasteryEstimate | None:
    own = [c for c in concepts if c.topic_id == topic_id and c.evidence_count]
    if not own:
        return None
    return MasteryEstimate(
        value=round(sum(c.p_known for c in own) / len(own), 4),
        method=f"{mastery.MODEL_VERSION}: mean P(known) over assessed concepts",
        evidence_count=sum(c.evidence_count for c in own),
    )


def get_topic_mastery(db: Session, student_id: str, topic_id: str) -> StudentTopicMastery:
    mappers.get_user(db, student_id, "student")
    mappers.get_topic(db, topic_id)
    concepts = concepts_with_prerequisites(db, topic_id)
    prerequisites = prerequisites_of(db, [c.id for c in concepts])
    traces = concept_traces(db, [student_id], [c.id for c in concepts])[student_id]
    items = []
    for c in concepts:
        traced = traces[c.id]
        items.append(
            ConceptMastery(
                concept_id=c.id,
                topic_id=c.topic_id,
                name=c.name,
                is_prerequisite=c.topic_id != topic_id,
                prerequisite_concept_ids=prerequisites[c.id],
                p_known=round(traced.p_known, 4),
                status=traced.status,
                evidence_count=traced.evidence_count,
                correct_count=traced.correct_count,
                last_evidence_at=traced.events[-1].observation.observed_at
                if traced.events
                else None,
                events=[_event(e) for e in traced.events],
            )
        )
    return StudentTopicMastery(
        student_id=student_id,
        topic_id=topic_id,
        model_version=mastery.MODEL_VERSION,
        parameters=BktParameters(**asdict(mastery.DEFAULT_PARAMS)),
        min_evidence=mastery.MIN_EVIDENCE,
        concepts=items,
        overall=_overall(topic_id, items),
        generated_at=utcnow(),
    )


def topic_mastery_estimate(db: Session, student_id: str, topic_id: str) -> MasteryEstimate | None:
    return get_topic_mastery(db, student_id, topic_id).overall


def get_diagnostic(db: Session, student_id: str, topic_id: str) -> DiagnosticPlan:
    """Greedy set cover: fewest questions covering every not-yet-confident concept. Ties go to
    questions the student has tried least, then easier, then seed order. Prerequisite topics
    are asked first."""
    current = get_topic_mastery(db, student_id, topic_id)
    targets = [c for c in current.concepts if c.status in ("not_assessed", "uncertain")]
    target_ids = [c.concept_id for c in targets]
    topic_of = {c.concept_id: c.topic_id for c in current.concepts}

    questions = db.scalars(
        select(QuestionRow)
        .where(QuestionRow.topic_id.in_({topic_of[c] for c in target_ids}))
        .order_by(QuestionRow.topic_id, QuestionRow.position)
    ).all()
    tried: dict[str, int] = defaultdict(int)
    for qid in db.scalars(
        select(AttemptRow.question_id).where(AttemptRow.student_id == student_id)
    ):
        tried[qid] += 1

    remaining = set(target_ids)
    chosen: list[tuple[QuestionRow, list[str]]] = []
    while remaining:
        best = min(
            questions,
            key=lambda q: (
                -len(remaining.intersection(q.concept_ids or [])),
                tried[q.id],
                _DIFFICULTY_ORDER.get(q.difficulty, 3),
                q.position,
            ),
            default=None,
        )
        covered = (
            [c for c in target_ids if c in remaining and c in (best.concept_ids or [])]
            if best
            else []
        )
        if not covered:
            break
        chosen.append((best, covered))
        remaining.difference_update(covered)
        questions = [q for q in questions if q.id != best.id]

    chosen.sort(key=lambda item: item[0].topic_id == topic_id)  # stable: prerequisites first
    return DiagnosticPlan(
        student_id=student_id,
        topic_id=topic_id,
        target_concept_ids=target_ids,
        items=[
            DiagnosticItem(
                question_id=q.id,
                topic_id=q.topic_id,
                title=q.title,
                difficulty=q.difficulty,
                concept_ids=covered,
            )
            for q, covered in chosen
        ],
        uncovered_concept_ids=[c for c in target_ids if c in remaining],
        generated_at=utcnow(),
    )

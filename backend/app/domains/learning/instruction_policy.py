"""Adaptive instructional decisions (A06). Pure functions: no database, no network.

Given a learner state (A04 mastery per concept, active A05 misconceptions and the decisions
already made for this topic) the policy picks ONE next action. Rules are checked in order and
the first that applies wins; every decision names its rule and says why, so the outcome can be
reviewed and evaluated:

1. prerequisite_gap        a prerequisite concept needs support, or a prerequisite
                           misconception is active                     -> prerequisite_lesson
2. check_prerequisite      a struggling concept's prerequisite is unassessed/uncertain
                                                                       -> understanding_check
3. recurring_misconception a misconception seen at least twice        -> worked_example,
                           then visual_demonstration, then understanding_check (to gather
                           the evidence that lets the concept recover), then repeat
4. needs_support           teaching ladder on the weakest concept:
                           explanation -> analogy -> visual_demonstration -> worked_example,
                           skipping actions already tried on it in the recent decisions;
                           when all are used up, prerequisite_lesson (if it has one)
5. assess                  a concept is not_assessed/uncertain        -> understanding_check
6. consolidate             a concept is developing                    -> understanding_check
7. progress                every concept mastered                      -> topic_progression

Concepts are taken in prerequisite order (a concept before those that need it), then by lowest
P(known). The policy assumes each previous decision was carried out before the next request
(the instructor asks for a decision when it needs its next move).
"""

from collections.abc import Sequence
from dataclasses import dataclass, field

POLICY_VERSION = "a06-rules-v1"
RECURRING_MISCONCEPTION = 2
RECENT_DECISIONS = 6
TEACHING_LADDER = ("explanation", "analogy", "visual_demonstration", "worked_example")


@dataclass(frozen=True)
class ConceptState:
    concept_id: str
    is_prerequisite: bool
    prerequisite_ids: tuple[str, ...]
    p_known: float
    status: str  # MasteryStatus
    evidence_count: int


@dataclass(frozen=True)
class ActiveMisconception:
    misconception_id: str
    concept_id: str
    occurrences: int


@dataclass(frozen=True)
class PastDecision:
    action: str
    concept_id: str | None


@dataclass(frozen=True)
class LearnerState:
    topic_id: str
    concepts: tuple[ConceptState, ...]
    misconceptions: tuple[ActiveMisconception, ...] = ()
    recent: tuple[PastDecision, ...] = ()  # most recent first
    lesson_for_concept: dict[str, str] = field(default_factory=dict)
    questions_for_concept: dict[str, tuple[str, ...]] = field(default_factory=dict)
    next_topic_id: str | None = None


@dataclass(frozen=True)
class Decision:
    action: str
    rule: str
    reason: str
    concept_id: str | None = None
    misconception_id: str | None = None
    lesson_id: str | None = None
    question_ids: tuple[str, ...] = ()
    next_topic_id: str | None = None


def _ordered(concepts: Sequence[ConceptState]) -> list[ConceptState]:
    """Prerequisites before the concepts that need them, then weakest first."""
    by_id = {c.concept_id: c for c in concepts}
    depth: dict[str, int] = {}

    def level(cid: str) -> int:
        if cid not in depth:
            pres = [p for p in by_id[cid].prerequisite_ids if p in by_id]
            depth[cid] = 1 + max((level(p) for p in pres), default=-1)
        return depth[cid]

    return sorted(concepts, key=lambda c: (level(c.concept_id), c.p_known, c.concept_id))


def _tried(state: LearnerState, concept_id: str) -> list[str]:
    return [d.action for d in state.recent[:RECENT_DECISIONS] if d.concept_id == concept_id]


def _check(state: LearnerState, c: ConceptState, rule: str, reason: str) -> Decision:
    return Decision(
        "understanding_check",
        rule,
        reason,
        concept_id=c.concept_id,
        question_ids=state.questions_for_concept.get(c.concept_id, ()),
    )


def _prerequisite_lesson(state: LearnerState, c: ConceptState, rule: str, reason: str, **extra):
    return Decision(
        "prerequisite_lesson",
        rule,
        reason,
        concept_id=c.concept_id,
        lesson_id=state.lesson_for_concept.get(c.concept_id),
        **extra,
    )


def decide(state: LearnerState) -> Decision:
    concepts = _ordered(state.concepts)
    by_id = {c.concept_id: c for c in concepts}
    own = [c for c in concepts if not c.is_prerequisite]
    prereqs = [c for c in concepts if c.is_prerequisite]
    misconceptions = sorted(
        state.misconceptions, key=lambda m: (-m.occurrences, m.misconception_id)
    )

    # 1. prerequisite gap
    for m in misconceptions:
        c = by_id.get(m.concept_id)
        if c is not None and c.is_prerequisite and c.status != "mastered":
            return _prerequisite_lesson(
                state,
                c,
                "prerequisite_gap",
                f"Misconception '{m.misconception_id}' ({m.occurrences}x) belongs to prerequisite "
                f"concept '{c.concept_id}'; reteach it before continuing.",
                misconception_id=m.misconception_id,
            )
    for c in prereqs:
        if c.status == "needs_support":
            return _prerequisite_lesson(
                state,
                c,
                "prerequisite_gap",
                f"Prerequisite concept '{c.concept_id}' needs support (P(known) {c.p_known:.2f}).",
            )

    struggling = [c for c in own if c.status == "needs_support"]
    # 2. rule out a prerequisite gap before reteaching
    for c in struggling:
        for pid in c.prerequisite_ids:
            p = by_id.get(pid)
            if p is not None and p.status in ("not_assessed", "uncertain"):
                return _check(
                    state,
                    p,
                    "check_prerequisite",
                    f"'{c.concept_id}' needs support and its prerequisite '{p.concept_id}' is "
                    f"{p.status}; check the prerequisite first.",
                )

    # 3. recurring misconception on the topic's own concepts
    for m in misconceptions:
        c = by_id.get(m.concept_id)
        if c is None or c.is_prerequisite or c.status == "mastered":
            continue
        if m.occurrences >= RECURRING_MISCONCEPTION:
            tried = _tried(state, c.concept_id)
            # Alternate showing with checking, so the policy also gathers the evidence that
            # lets the concept recover (otherwise it would only ever show examples).
            last = tried[:1]
            action = (
                "visual_demonstration"
                if last == ["worked_example"]
                else "understanding_check"
                if last == ["visual_demonstration"]
                else "worked_example"
            )
            return Decision(
                action,
                "recurring_misconception",
                f"Misconception '{m.misconception_id}' seen {m.occurrences} times on "
                f"'{c.concept_id}'; next: {action.replace('_', ' ')}"
                + (
                    " contrasting it."
                    if action != "understanding_check"
                    else " to see if it stuck."
                ),
                concept_id=c.concept_id,
                misconception_id=m.misconception_id,
                lesson_id=state.lesson_for_concept.get(c.concept_id),
                question_ids=(
                    state.questions_for_concept.get(c.concept_id, ())
                    if action == "understanding_check"
                    else ()
                ),
            )

    # 4. teaching ladder on the weakest struggling concept
    if struggling:
        c = struggling[0]
        tried = _tried(state, c.concept_id)
        untried = [a for a in TEACHING_LADDER if a not in tried]
        if untried:
            return Decision(
                untried[0],
                "needs_support",
                f"'{c.concept_id}' needs support (P(known) {c.p_known:.2f}); already tried: "
                f"{', '.join(tried) or 'nothing'}.",
                concept_id=c.concept_id,
                lesson_id=state.lesson_for_concept.get(c.concept_id),
            )
        weak_prereq = next(
            (by_id[p] for p in c.prerequisite_ids if p in by_id and by_id[p].status != "mastered"),
            None,
        )
        if weak_prereq is not None:
            return _prerequisite_lesson(
                state,
                weak_prereq,
                "needs_support",
                f"Every teaching approach was tried on '{c.concept_id}'; revisit its "
                f"prerequisite '{weak_prereq.concept_id}'.",
            )
        return Decision(
            "worked_example",
            "needs_support",
            f"Every teaching approach was tried on '{c.concept_id}'; repeat with a new worked "
            "example and flag for teacher review.",
            concept_id=c.concept_id,
            lesson_id=state.lesson_for_concept.get(c.concept_id),
        )

    # 5./6. assess, then consolidate
    for statuses, rule in (
        (("not_assessed", "uncertain"), "assess"),
        (("developing",), "consolidate"),
    ):
        for c in concepts:
            if c.status in statuses:
                return _check(
                    state,
                    c,
                    rule,
                    f"'{c.concept_id}' is {c.status} ({c.evidence_count} observations); "
                    + ("gather evidence." if rule == "assess" else "practise to consolidate."),
                )

    # 7. everything mastered
    return Decision(
        "topic_progression",
        "progress",
        "Every concept of the topic and its prerequisites is mastered."
        + ("" if state.next_topic_id else " No further topic is available yet."),
        next_topic_id=state.next_topic_id,
    )

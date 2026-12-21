"""Concept mastery by Bayesian Knowledge Tracing (A04). Pure functions: no database.

Evidence comes from practice attempts. Each attempt gives at most one observation per concept:

* incorrect – a step in the attempt was diagnosed (A05) with a misconception of that concept;
* correct   – the attempt solved the question (a final answer) without the level-3 hint, and
              no misconception of the concept appeared;
* incorrect – the attempt needed the level-3 "explicit next step" hint, or was completed
              without an answer and no misconception explains why (gave up).

Unfinished attempts only contribute their misconceptions. Deferred (unclassified) mistakes are
never pinned on a concept. Mastery is recomputed from the stored attempts on every read, so it
is always consistent with the current `MODEL_VERSION`; the returned events are the provenance.

Standard BKT update (Corbett & Anderson 1995), per observation:

    correct:   P(L | obs) = P(L)(1 - S) / (P(L)(1 - S) + (1 - P(L))G)
    incorrect: P(L | obs) = P(L)S       / (P(L)S       + (1 - P(L))(1 - G))
    then learning:  P(L) = P(L | obs) + (1 - P(L | obs))T

Parameters are the same textbook defaults for every concept until there is data to fit them.
Fewer than `MIN_EVIDENCE` observations is reported as `uncertain`, whatever P(L) says.
"""

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime

MODEL_VERSION = "a04-bkt-v1"
MIN_EVIDENCE = 3
MASTERED_AT = 0.95
NEEDS_SUPPORT_BELOW = 0.4
BOTTOM_OUT_HINT_LEVEL = 3


@dataclass(frozen=True)
class BktParams:
    p_init: float = 0.3
    p_transit: float = 0.15
    p_slip: float = 0.1
    p_guess: float = 0.2


DEFAULT_PARAMS = BktParams()


@dataclass(frozen=True)
class MisconceptionStep:
    step_id: str
    misconception_id: str
    concept_id: str
    submitted_at: datetime


@dataclass(frozen=True)
class AttemptFacts:
    attempt_id: str
    question_concept_ids: tuple[str, ...]
    status: str  # in_progress | completed | abandoned
    solved: bool
    max_hint_level: int
    misconception_steps: tuple[MisconceptionStep, ...]
    started_at: datetime
    completed_at: datetime | None


@dataclass(frozen=True)
class Observation:
    concept_id: str
    correct: bool
    observed_at: datetime
    attempt_id: str
    step_ids: tuple[str, ...]
    misconception_id: str | None
    reason: str


@dataclass(frozen=True)
class Event:
    observation: Observation
    p_before: float
    p_after: float


@dataclass(frozen=True)
class ConceptTrace:
    concept_id: str
    p_known: float
    status: str  # MasteryStatus
    events: tuple[Event, ...]

    @property
    def evidence_count(self) -> int:
        return len(self.events)

    @property
    def correct_count(self) -> int:
        return sum(e.observation.correct for e in self.events)


def observations(attempts: Iterable[AttemptFacts]) -> dict[str, list[Observation]]:
    """Observations per concept, oldest first."""
    found: dict[str, list[Observation]] = defaultdict(list)
    for a in attempts:
        if a.status == "abandoned":
            continue
        by_concept: dict[str, list[MisconceptionStep]] = defaultdict(list)
        for s in a.misconception_steps:
            by_concept[s.concept_id].append(s)
        for concept_id, steps in by_concept.items():
            found[concept_id].append(
                Observation(
                    concept_id,
                    False,
                    max(s.submitted_at for s in steps),
                    a.attempt_id,
                    tuple(s.step_id for s in steps),
                    steps[0].misconception_id,
                    "misconception",
                )
            )
        if a.status != "completed" or a.completed_at is None:
            continue
        if a.solved and a.max_hint_level < BOTTOM_OUT_HINT_LEVEL:
            outcome, reason = True, "solved"
        elif a.solved:
            outcome, reason = False, "solved_with_explicit_hint"
        elif by_concept:
            continue  # the misconception already explains the unfinished attempt
        else:
            outcome, reason = False, "not_solved"
        for concept_id in a.question_concept_ids:
            if concept_id not in by_concept:
                found[concept_id].append(
                    Observation(concept_id, outcome, a.completed_at, a.attempt_id, (), None, reason)
                )
    for items in found.values():
        items.sort(key=lambda o: (o.observed_at, o.attempt_id))
    return found


def update(p: float, correct: bool, params: BktParams = DEFAULT_PARAMS) -> float:
    if correct:
        evidence = p * (1 - params.p_slip)
        posterior = evidence / (evidence + (1 - p) * params.p_guess)
    else:
        evidence = p * params.p_slip
        posterior = evidence / (evidence + (1 - p) * (1 - params.p_guess))
    return posterior + (1 - posterior) * params.p_transit


def status(p_known: float, evidence_count: int) -> str:
    if evidence_count == 0:
        return "not_assessed"
    if evidence_count < MIN_EVIDENCE:
        return "uncertain"
    if p_known >= MASTERED_AT:
        return "mastered"
    if p_known < NEEDS_SUPPORT_BELOW:
        return "needs_support"
    return "developing"


def trace(
    concept_id: str, obs: Iterable[Observation], params: BktParams = DEFAULT_PARAMS
) -> ConceptTrace:
    p = params.p_init
    events = []
    for o in obs:
        after = update(p, o.correct, params)
        events.append(Event(o, p, after))
        p = after
    return ConceptTrace(concept_id, p, status(p, len(events)), tuple(events))

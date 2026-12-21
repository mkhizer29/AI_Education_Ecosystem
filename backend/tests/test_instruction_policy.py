"""A06 decision engine: expected actions for controlled learner states, logging and the API."""

import pytest
from fastapi.testclient import TestClient

from app.contracts.learning import InstructionalDecision, InstructionalDecisionList
from app.domains.learning.instruction_policy import (
    TEACHING_LADDER,
    ActiveMisconception,
    ConceptState,
    LearnerState,
    PastDecision,
    decide,
)

API = "/api/v1"
STUDENT = "stu_demo_ali"
SLE = "topic_simultaneous_linear_equations"
LEQ = "topic_linear_equations_one_unknown"

PRE = "concept_leq_inverse_operations"
ELIM = "concept_sle_elimination"
SUB = "concept_sle_back_substitution"
P_OF = {
    "not_assessed": 0.3,
    "uncertain": 0.5,
    "needs_support": 0.2,
    "developing": 0.7,
    "mastered": 0.97,
}


def state(
    statuses: dict[str, str],
    misconceptions: tuple = (),
    recent: tuple = (),
    next_topic_id: str | None = None,
) -> LearnerState:
    prerequisites = {PRE: (), ELIM: (PRE,), SUB: (ELIM, PRE)}
    return LearnerState(
        topic_id=SLE,
        concepts=tuple(
            ConceptState(
                cid,
                cid == PRE,
                prerequisites[cid],
                P_OF[statuses.get(cid, "mastered")],
                statuses.get(cid, "mastered"),
                0 if statuses.get(cid) == "not_assessed" else 4,
            )
            for cid in (SUB, ELIM, PRE)
        ),
        misconceptions=tuple(ActiveMisconception(*m) for m in misconceptions),
        recent=tuple(PastDecision(*r) for r in recent),
        lesson_for_concept={
            PRE: "lesson_leq_inverse_operations",
            ELIM: "lesson_sle_elimination_intro",
        },
        questions_for_concept={PRE: ("q_leq_001",), ELIM: ("q_sle_001", "q_sle_002")},
        next_topic_id=next_topic_id,
    )


# (name, learner state, expected (action, rule, concept))
CONTROLLED = [
    (
        "prerequisite misconception -> reteach prerequisite",
        state(
            {ELIM: "needs_support", PRE: "developing"},
            misconceptions=[("misc_leq_term_moved", PRE, 1)],
        ),
        ("prerequisite_lesson", "prerequisite_gap", PRE),
    ),
    (
        "weak prerequisite -> reteach prerequisite",
        state({PRE: "needs_support", ELIM: "developing"}),
        ("prerequisite_lesson", "prerequisite_gap", PRE),
    ),
    (
        "struggling with unassessed prerequisite -> check prerequisite first",
        state({PRE: "not_assessed", ELIM: "needs_support"}),
        ("understanding_check", "check_prerequisite", PRE),
    ),
    (
        "recurring misconception -> worked example",
        state({ELIM: "developing"}, misconceptions=[("misc_sle_sign", ELIM, 2)]),
        ("worked_example", "recurring_misconception", ELIM),
    ),
    (
        "recurring misconception after a worked example -> visual demonstration",
        state(
            {ELIM: "developing"},
            misconceptions=[("misc_sle_sign", ELIM, 3)],
            recent=[("worked_example", ELIM)],
        ),
        ("visual_demonstration", "recurring_misconception", ELIM),
    ),
    (
        "recurring misconception after a demonstration -> check it stuck",
        state(
            {ELIM: "developing"},
            misconceptions=[("misc_sle_sign", ELIM, 3)],
            recent=[("visual_demonstration", ELIM), ("worked_example", ELIM)],
        ),
        ("understanding_check", "recurring_misconception", ELIM),
    ),
    (
        "single misconception does not trigger the recurring rule",
        state({ELIM: "developing"}, misconceptions=[("misc_sle_sign", ELIM, 1)]),
        ("understanding_check", "consolidate", ELIM),
    ),
    (
        "needs support, nothing tried -> explanation",
        state({ELIM: "needs_support"}),
        ("explanation", "needs_support", ELIM),
    ),
    (
        "explanation tried -> analogy",
        state({ELIM: "needs_support"}, recent=[("explanation", ELIM)]),
        ("analogy", "needs_support", ELIM),
    ),
    (
        "explanation and analogy tried -> visual demonstration",
        state({ELIM: "needs_support"}, recent=[("analogy", ELIM), ("explanation", ELIM)]),
        ("visual_demonstration", "needs_support", ELIM),
    ),
    (
        "ladder exhausted, prerequisite not mastered -> prerequisite lesson",
        state(
            {ELIM: "needs_support", PRE: "developing"},
            recent=[(a, ELIM) for a in reversed(TEACHING_LADDER)],
        ),
        ("prerequisite_lesson", "needs_support", PRE),
    ),
    (
        "ladder exhausted, prerequisites mastered -> another worked example",
        state({ELIM: "needs_support"}, recent=[(a, ELIM) for a in reversed(TEACHING_LADDER)]),
        ("worked_example", "needs_support", ELIM),
    ),
    (
        "prerequisites taught first: weakest earlier concept wins",
        state({ELIM: "needs_support", SUB: "needs_support"}),
        ("explanation", "needs_support", ELIM),
    ),
    (
        "unassessed -> understanding check, prerequisite before dependants",
        state({PRE: "not_assessed", ELIM: "not_assessed", SUB: "not_assessed"}),
        ("understanding_check", "assess", PRE),
    ),
    (
        "uncertain -> understanding check",
        state({SUB: "uncertain"}),
        ("understanding_check", "assess", SUB),
    ),
    (
        "developing -> consolidate",
        state({SUB: "developing"}),
        ("understanding_check", "consolidate", SUB),
    ),
    (
        "all mastered -> topic progression",
        state({}, next_topic_id="topic_next"),
        ("topic_progression", "progress", None),
    ),
    (
        "mastered concept's old misconception is ignored",
        state({}, misconceptions=[("misc_sle_sign", ELIM, 5)]),
        ("topic_progression", "progress", None),
    ),
]


@pytest.mark.parametrize(
    ("name", "learner", "expected"), CONTROLLED, ids=[c[0] for c in CONTROLLED]
)
def test_controlled_states_give_expected_actions(name, learner, expected) -> None:
    decision = decide(learner)
    assert (decision.action, decision.rule, decision.concept_id) == expected, decision.reason
    assert decision.reason


def test_decisions_carry_teaching_material() -> None:
    lesson = decide(state({PRE: "needs_support"}))
    assert lesson.lesson_id == "lesson_leq_inverse_operations"
    check = decide(state({ELIM: "uncertain"}))
    assert check.question_ids == ("q_sle_001", "q_sle_002")
    progress = decide(state({}, next_topic_id="topic_next"))
    assert progress.next_topic_id == "topic_next"
    misconception = decide(state({ELIM: "developing"}, misconceptions=[("misc_sle_sign", ELIM, 2)]))
    assert misconception.misconception_id == "misc_sle_sign"


def test_only_recent_decisions_on_the_same_concept_count() -> None:
    other = state({ELIM: "needs_support"}, recent=[("explanation", SUB), ("analogy", SUB)])
    assert decide(other).action == "explanation"


# --- API ------------------------------------------------------------------------------------
def next_action(client: TestClient, topic_id: str = SLE, **body) -> InstructionalDecision:
    r = client.post(f"{API}/students/{STUDENT}/topics/{topic_id}/next-action", json=body)
    assert r.status_code == 201, r.text
    return InstructionalDecision.model_validate(r.json())


def _attempt_with_steps(client: TestClient, question_id: str, *expressions: str) -> str:
    r = client.post(
        f"{API}/practice/attempts", json={"student_id": STUDENT, "question_id": question_id}
    )
    attempt_id = r.json()["attempt_id"]
    for index, expression in enumerate(expressions):
        r = client.post(
            f"{API}/practice/attempts/{attempt_id}/steps",
            json={"step_index": index, "expression": expression},
        )
        assert r.status_code == 200, r.text
    return attempt_id


def test_new_student_is_assessed_prerequisite_first_and_logged(client: TestClient) -> None:
    decision = next_action(client, session_id="ses_0123456789abcdef")
    assert (decision.action, decision.rule, decision.concept_id) == (
        "understanding_check",
        "assess",
        PRE,
    )
    assert decision.question_ids == ["q_leq_001", "q_leq_002"]
    assert decision.session_id == "ses_0123456789abcdef"
    assert decision.policy_version == "a06-rules-v1"
    assert decision.mastery_model_version == "a04-bkt-v1"
    assert {c.concept_id for c in decision.inputs.concepts} == {
        PRE,
        ELIM,
        SUB,
        "concept_sle_scaling",
    }
    assert decision.inputs.recent_actions == []

    logged = InstructionalDecisionList.model_validate(
        client.get(f"{API}/students/{STUDENT}/topics/{SLE}/decisions").json()
    )
    assert logged.decisions == [decision]


def test_prerequisite_mistake_in_practice_leads_to_prerequisite_lesson(client: TestClient) -> None:
    _attempt_with_steps(client, "q_sle_001", "3x = 9", "x = 3", "3 - y = 2", "-y = 2 + 3")
    decision = next_action(client)
    assert (decision.action, decision.rule, decision.concept_id) == (
        "prerequisite_lesson",
        "prerequisite_gap",
        PRE,
    )
    assert decision.misconception_id == "misc_leq_term_moved_without_sign_change"
    assert decision.lesson_id == "lesson_leq_inverse_operations"
    [m] = decision.inputs.active_misconceptions
    assert (m.misconception_id, m.occurrences) == ("misc_leq_term_moved_without_sign_change", 1)


def test_recent_decisions_are_fed_back_into_the_policy(client: TestClient) -> None:
    first = next_action(client)
    second = next_action(client)
    assert [a.action for a in second.inputs.recent_actions] == [first.action]
    assert (
        len(
            InstructionalDecisionList.model_validate(
                client.get(f"{API}/students/{STUDENT}/topics/{SLE}/decisions").json()
            ).decisions
        )
        == 2
    )


def test_decisions_are_per_student_and_topic(client: TestClient) -> None:
    next_action(client)
    r = client.get(f"{API}/students/{STUDENT}/topics/{LEQ}/decisions")
    assert r.json() == {"decisions": []}
    r = client.get(f"{API}/students/stu_demo_sara/topics/{SLE}/decisions")
    assert r.json() == {"decisions": []}


@pytest.mark.parametrize(
    ("method", "path", "status"),
    [
        ("post", f"/students/stu_nobody/topics/{SLE}/next-action", 404),
        ("post", f"/students/{STUDENT}/topics/topic_missing/next-action", 404),
        ("get", f"/students/stu_nobody/topics/{SLE}/decisions", 404),
        ("get", f"/students/{STUDENT}/topics/topic_missing/decisions", 404),
    ],
)
def test_unknown_ids_are_rejected(client: TestClient, method: str, path: str, status: int) -> None:
    kwargs = {"json": {}} if method == "post" else {}
    assert getattr(client, method)(f"{API}{path}", **kwargs).status_code == status


def test_bad_session_id_is_rejected(client: TestClient) -> None:
    r = client.post(
        f"{API}/students/{STUDENT}/topics/{SLE}/next-action", json={"session_id": "not-a-session"}
    )
    assert r.status_code == 422


def test_recurring_check_carries_questions() -> None:
    learner = state(
        {ELIM: "developing"},
        misconceptions=[("misc_sle_sign", ELIM, 2)],
        recent=[("visual_demonstration", ELIM)],
    )
    assert decide(learner).question_ids == ("q_sle_001", "q_sle_002")


def test_next_action_body_is_optional(client: TestClient) -> None:
    r = client.post(f"{API}/students/{STUDENT}/topics/{SLE}/next-action")
    assert r.status_code == 201, r.text
    assert r.json()["session_id"] is None

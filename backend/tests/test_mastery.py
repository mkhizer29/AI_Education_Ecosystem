"""A04 mastery: BKT maths, evidence rules, the mastery/diagnostic API and provenance."""

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.contracts.learning import DiagnosticPlan, StudentTopicEvidence, StudentTopicMastery
from app.domains.learning import mastery
from app.domains.learning.mastery import AttemptFacts, MisconceptionStep

API = "/api/v1"
STUDENT = "stu_demo_ali"
SLE = "topic_simultaneous_linear_equations"
LEQ = "topic_linear_equations_one_unknown"
T0 = datetime(2026, 11, 1, tzinfo=UTC)


# --- BKT --------------------------------------------------------------------------------------
def test_update_matches_hand_computed_bkt() -> None:
    p = mastery.DEFAULT_PARAMS
    # correct from 0.3: 0.3*0.9 / (0.27 + 0.7*0.2) = 0.658536..., then + (1 - .)*0.15
    assert mastery.update(0.3, True) == pytest.approx(0.658536585 + (1 - 0.658536585) * 0.15)
    # incorrect from 0.3: 0.3*0.1 / (0.03 + 0.7*0.8) = 0.050847..., then learning
    assert mastery.update(0.3, False) == pytest.approx(0.050847458 + (1 - 0.050847458) * 0.15)
    assert p.p_init == 0.3


def test_trace_is_monotonic_with_consistent_evidence() -> None:
    right = [_obs(True, i) for i in range(6)]
    ps = [e.p_after for e in mastery.trace("c", right).events]
    assert ps == sorted(ps) and ps[-1] >= mastery.MASTERED_AT
    wrong = [_obs(False, i) for i in range(6)]
    assert mastery.trace("c", wrong).p_known < mastery.NEEDS_SUPPORT_BELOW


@pytest.mark.parametrize(
    ("p", "n", "expected"),
    [
        (0.3, 0, "not_assessed"),
        (0.99, 1, "uncertain"),  # sparse evidence is never shown as mastered
        (0.01, 2, "uncertain"),
        (0.96, 3, "mastered"),
        (0.2, 3, "needs_support"),
        (0.6, 5, "developing"),
    ],
)
def test_status(p: float, n: int, expected: str) -> None:
    assert mastery.status(p, n) == expected


# --- Evidence rules ---------------------------------------------------------------------------
def _obs(correct: bool, minute: int) -> mastery.Observation:
    return mastery.Observation(
        "c", correct, T0 + timedelta(minutes=minute), f"att_{minute}", (), None, "x"
    )


def _attempt(**overrides) -> AttemptFacts:
    values = dict(
        attempt_id="att_1",
        question_concept_ids=("concept_a", "concept_b"),
        status="completed",
        solved=True,
        max_hint_level=0,
        misconception_steps=(),
        started_at=T0,
        completed_at=T0 + timedelta(minutes=5),
    )
    values.update(overrides)
    return AttemptFacts(**values)


def _misc_step(concept: str = "concept_a") -> MisconceptionStep:
    return MisconceptionStep("step_1", "misc_x", concept, T0 + timedelta(minutes=1))


def _summary(found: dict) -> dict:
    return {c: [(o.correct, o.reason) for o in obs] for c, obs in found.items()}


def test_solved_attempt_is_correct_for_every_question_concept() -> None:
    found = mastery.observations([_attempt()])
    assert _summary(found) == {
        "concept_a": [(True, "solved")],
        "concept_b": [(True, "solved")],
    }


def test_misconception_counts_against_its_concept_only() -> None:
    found = mastery.observations([_attempt(misconception_steps=(_misc_step(),))])
    assert _summary(found) == {
        "concept_a": [(False, "misconception")],
        "concept_b": [(True, "solved")],
    }
    assert found["concept_a"][0].step_ids == ("step_1",)


def test_prerequisite_misconception_adds_evidence_outside_the_question() -> None:
    found = mastery.observations([_attempt(misconception_steps=(_misc_step("concept_pre"),))])
    assert _summary(found)["concept_pre"] == [(False, "misconception")]


@pytest.mark.parametrize(
    ("overrides", "expected"),
    [
        ({"max_hint_level": 3}, [(False, "solved_with_explicit_hint")]),
        ({"max_hint_level": 2}, [(True, "solved")]),
        ({"solved": False}, [(False, "not_solved")]),
    ],
)
def test_completion_outcomes(overrides: dict, expected: list) -> None:
    assert _summary(mastery.observations([_attempt(**overrides)]))["concept_a"] == expected


def test_unfinished_attempts_with_an_explaining_misconception_do_not_penalize_the_rest() -> None:
    found = mastery.observations([_attempt(solved=False, misconception_steps=(_misc_step(),))])
    assert _summary(found) == {"concept_a": [(False, "misconception")]}


@pytest.mark.parametrize("status", ["in_progress", "abandoned"])
def test_unfinished_attempts_only_give_misconceptions(status: str) -> None:
    found = mastery.observations([_attempt(status=status, completed_at=None)])
    assert found == {}
    found = mastery.observations(
        [_attempt(status=status, completed_at=None, misconception_steps=(_misc_step(),))]
    )
    assert _summary(found) == (
        {} if status == "abandoned" else {"concept_a": [(False, "misconception")]}
    )


# --- API --------------------------------------------------------------------------------------
def _start(client: TestClient, question_id: str) -> str:
    r = client.post(
        f"{API}/practice/attempts", json={"student_id": STUDENT, "question_id": question_id}
    )
    assert r.status_code == 201, r.text
    return r.json()["attempt_id"]


def _steps(client: TestClient, attempt_id: str, *expressions: str) -> None:
    for index, expression in enumerate(expressions):
        r = client.post(
            f"{API}/practice/attempts/{attempt_id}/steps",
            json={"step_index": index, "expression": expression},
        )
        assert r.status_code == 200, r.text


def _complete(client: TestClient, attempt_id: str) -> None:
    assert client.post(f"{API}/practice/attempts/{attempt_id}/complete").status_code == 200


def solve(client: TestClient, question_id: str = "q_leq_001") -> str:
    answers = {
        "q_leq_001": ("3x = 15", "x = 5"),
        "q_leq_002": ("3x - 7 = 8", "3x = 15", "x = 5"),
        "q_sle_001": ("3x = 9", "x = 3", "3 - y = 2", "y = 1"),
    }
    attempt_id = _start(client, question_id)
    _steps(client, attempt_id, *answers[question_id])
    _complete(client, attempt_id)
    return attempt_id


def get_mastery(client: TestClient, topic_id: str = SLE) -> StudentTopicMastery:
    r = client.get(f"{API}/students/{STUDENT}/topics/{topic_id}/mastery")
    assert r.status_code == 200, r.text
    return StudentTopicMastery.model_validate(r.json())


def by_concept(m: StudentTopicMastery) -> dict:
    return {c.concept_id: c for c in m.concepts}


def test_mastery_without_evidence_is_the_prior_and_not_assessed(client: TestClient) -> None:
    m = get_mastery(client)
    assert [c.concept_id for c in m.concepts] == [
        "concept_sle_back_substitution",
        "concept_sle_elimination",
        "concept_sle_scaling",
        "concept_leq_inverse_operations",  # prerequisite, after the topic's own concepts
    ]
    assert all(c.status == "not_assessed" and c.p_known == 0.3 for c in m.concepts)
    assert by_concept(m)["concept_leq_inverse_operations"].is_prerequisite is True
    assert m.overall is None
    assert (m.model_version, m.min_evidence) == ("a04-bkt-v1", 3)


def test_answers_update_mastery_with_provenance(client: TestClient) -> None:
    attempt_id = solve(client, "q_leq_001")
    concept = by_concept(get_mastery(client, LEQ))["concept_leq_inverse_operations"]
    assert concept.status == "uncertain"  # one observation is sparse evidence
    assert concept.p_known > 0.3
    [event] = concept.events
    assert (event.attempt_id, event.outcome, event.reason) == (attempt_id, "correct", "solved")
    assert (event.p_before, event.p_after) == (0.3, concept.p_known)

    solve(client, "q_leq_002")
    solve(client, "q_leq_001")
    concept = by_concept(get_mastery(client, LEQ))["concept_leq_inverse_operations"]
    assert concept.evidence_count == concept.correct_count == 3
    assert concept.status == "mastered"
    assert [e.p_before for e in concept.events[1:]] == [e.p_after for e in concept.events[:-1]]


def test_prerequisite_misconception_lowers_the_prerequisite_concept(client: TestClient) -> None:
    attempt_id = _start(client, "q_leq_001")
    _steps(client, attempt_id, "3x = 23")  # moved +4 without changing its sign
    m = get_mastery(client)  # asked for the SLE topic: the prerequisite is included
    concept = by_concept(m)["concept_leq_inverse_operations"]
    [event] = concept.events
    assert (event.outcome, event.reason) == ("incorrect", "misconception")
    assert event.misconception_id == "misc_leq_term_moved_without_sign_change"
    assert len(event.step_ids) == 1
    assert concept.p_known < 0.3


def test_evidence_endpoint_now_reports_topic_mastery(client: TestClient) -> None:
    solve(client, "q_sle_001")
    r = client.get(f"{API}/students/{STUDENT}/topics/{SLE}/evidence")
    evidence = StudentTopicEvidence.model_validate(r.json())
    assert evidence.mastery is not None
    assert evidence.mastery.method.startswith("a04-bkt-v1")
    assert evidence.mastery.evidence_count == 2  # elimination + back-substitution
    assert evidence.mastery.value == get_mastery(client).overall.value


def test_diagnostic_covers_every_concept_prerequisites_first(client: TestClient) -> None:
    r = client.get(f"{API}/students/{STUDENT}/topics/{SLE}/diagnostic")
    plan = DiagnosticPlan.model_validate(r.json())
    assert set(plan.target_concept_ids) == {c.concept_id for c in get_mastery(client).concepts}
    assert plan.items[0].topic_id == LEQ
    covered = {c for item in plan.items for c in item.concept_ids}
    assert covered == set(plan.target_concept_ids) and plan.uncovered_concept_ids == []
    assert [i.question_id for i in plan.items] == ["q_leq_001", "q_sle_003"]  # minimal cover


def test_diagnostic_shrinks_as_evidence_arrives(client: TestClient) -> None:
    for question_id in ("q_leq_001", "q_leq_002", "q_leq_001"):
        solve(client, question_id)
    plan = DiagnosticPlan.model_validate(
        client.get(f"{API}/students/{STUDENT}/topics/{SLE}/diagnostic").json()
    )
    assert "concept_leq_inverse_operations" not in plan.target_concept_ids
    assert all(item.topic_id == SLE for item in plan.items)


def test_mastery_is_per_student(client: TestClient) -> None:
    solve(client, "q_leq_001")
    r = client.get(f"{API}/students/stu_demo_sara/topics/{LEQ}/mastery")
    assert all(c["evidence_count"] == 0 for c in r.json()["concepts"])


@pytest.mark.parametrize(
    ("path", "status"),
    [
        (f"/students/stu_nobody/topics/{SLE}/mastery", 404),
        (f"/students/tch_demo_khan/topics/{SLE}/mastery", 422),
        (f"/students/{STUDENT}/topics/topic_missing/mastery", 404),
        (f"/students/stu_nobody/topics/{SLE}/diagnostic", 404),
        (f"/students/{STUDENT}/topics/topic_missing/diagnostic", 404),
    ],
)
def test_mastery_rejects_unknown_ids(client: TestClient, path: str, status: int) -> None:
    assert client.get(f"{API}{path}").status_code == status

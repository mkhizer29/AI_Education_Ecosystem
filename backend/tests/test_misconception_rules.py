"""A05 misconception rules: labelled cases, deferral, seed consistency and the practice API."""

import json

import pytest
from fastapi.testclient import TestClient

from app.contracts.curriculum import QuestionReference
from app.contracts.practice import Attempt, StepCheckResult
from app.core.config import REPO_ROOT
from app.domains.learning.misconception_rules import RULES, diagnose
from app.domains.learning.step_checker import holds_at, parse_step, solution_values

API = "/api/v1"
_SEED = json.loads((REPO_ROOT / "backend/seed/curriculum.json").read_text("utf-8"))
_QUESTIONS = {q["question_id"]: q for q in _SEED["questions"]}


def run(question_id: str, step: str, earlier: tuple[str, ...] = ()):
    q = _QUESTIONS[question_id]
    reference = QuestionReference.model_validate(q["reference"])
    variables = q["answer_variables"]
    equations = parse_step(step, variables)
    wrong = [e for e in equations if not holds_at(e.expr, solution_values(reference))]
    assert wrong, f"'{step}' is not an incorrect step for {question_id}"
    working = [(t, parse_step(t, variables)) for t in [*reference.given_equations, *earlier]]
    return diagnose(wrong, working, variables)


# (question, earlier correct steps, incorrect step, expected category). Each case is a mistake
# a student plausibly makes; the expected label is what a teacher would call it.
LABELLED = [
    ("q_sle_001", (), "3x + 2y = 9", "sign_error"),  # added, -y treated as +y
    ("q_sle_003", (), "5x + 4y = 16", "sign_error"),  # added, -y treated as +y
    ("q_sle_001", (), "3x = 5", "inconsistent_operation"),  # left added, right subtracted
    ("q_sle_002", (), "2x = 20", "inconsistent_operation"),
    ("q_sle_003", (), "5x + 2y = 10", "inconsistent_operation"),
    ("q_sle_003", ("9*x - 3*y = 9",), "11x = 4", "inconsistent_operation"),
    ("q_sle_003", (), "9x - 3y = 3", "partial_scaling"),  # right-hand side not scaled
    ("q_sle_003", (), "9x - y = 9", "partial_scaling"),  # -y not scaled
    ("q_leq_001", (), "3x = 23", "inverse_operation"),
    ("q_leq_001", (), "3x = 19 + 4", "inverse_operation"),
    ("q_leq_002", (), "3x = 1", "inverse_operation"),
    ("q_leq_002", (), "7x - 7 = 8", "inverse_operation"),  # -2x moved as +2x
    # Prerequisite gap inside a simultaneous-equations question.
    ("q_sle_001", ("x = 3", "3 - y = 2"), "-y = 2 + 3", "inverse_operation"),
    ("q_sle_001", (), "3x = 8", "calculation_error"),
    ("q_sle_001", ("3*x = 9",), "x = 4", "calculation_error"),
    ("q_sle_003", ("9*x - 3*y = 9",), "11x = 20", "calculation_error"),
    ("q_leq_001", (), "3x = 16", "calculation_error"),
]

# Wrong steps no rule explains: they must be deferred, never given a misconception.
DEFERRED = [
    ("q_leq_001", (), "x = 12"),  # 15 - 3? 19 - 4 - 3? not determinable
    ("q_leq_002", (), "x = 7"),
    ("q_sle_001", (), "x + y = 1"),
    ("q_sle_002", (), "7x - 5y = 1"),
    ("q_sle_001", (), "x*y = 2"),  # non-linear: not analysed
    # A positive term mishandled is not "a negative term treated as positive".
    ("q_sle_002", (), "2x + 4y = 4"),
    # Bare wrong answers: two-equation rules with multipliers fit these by coincidence.
    ("q_sle_001", (), "x = 9"),  # more likely "forgot to divide 3x = 9"
    ("q_sle_001", (), "x = 5"),
    ("q_sle_001", (), "x = -9"),
    ("q_sle_001", (), "y = -3"),
    ("q_sle_002", (), "x = 1"),
    ("q_sle_002", (), "x = 5"),
    ("q_sle_002", (), "x = -1"),
    ("q_sle_002", (), "x = 10"),
]


@pytest.mark.parametrize(("question_id", "earlier", "step", "category"), LABELLED)
def test_labelled_mistakes_get_their_category(question_id, earlier, step, category) -> None:
    result = run(question_id, step, earlier)
    assert result.category == category, result
    assert result.rule_id is not None and result.sources
    rule = RULES[result.rule_id]
    assert result.misconception_id == rule.misconception_id
    assert result.confidence == rule.confidence


@pytest.mark.parametrize(("question_id", "earlier", "step"), DEFERRED)
def test_unexplained_mistakes_are_deferred(question_id, earlier, step) -> None:
    result = run(question_id, step, earlier)
    assert result.category == "unclassified", result
    assert result.misconception_id is None and result.rule_id is None
    assert result.deferred_reason


def test_labelled_set_precision_is_perfect() -> None:
    """Never a wrong label: every labelled case is right, every unexplained one deferred."""
    wrong = [
        (q, step, got.category)
        for q, earlier, step, expected in LABELLED
        if (got := run(q, step, earlier)).category != expected
    ]
    wrong += [
        (q, step, got.category)
        for q, earlier, step in DEFERRED
        if (got := run(q, step, earlier)).category != "unclassified"
    ]
    assert wrong == []


def test_rules_point_at_seeded_misconceptions() -> None:
    seeded = {m["misconception_id"] for m in _SEED["misconceptions"]}
    assert {r.misconception_id for r in RULES.values() if r.misconception_id} <= seeded


@pytest.mark.parametrize(
    ("question_id", "mistake"),
    [
        (q["question_id"], m)
        for q in _SEED["questions"]
        for m in q["reference"]["known_mistakes"]
        if m["misconception_id"] != "misc_sle_incomplete_solution"  # a valid step, not wrong
    ],
)
def test_rules_agree_with_every_seeded_known_mistake(question_id: str, mistake: dict) -> None:
    """The rules must reach the same misconception as the content author, unaided."""
    result = run(question_id, mistake["example_step"])
    assert result.misconception_id == mistake["misconception_id"], result


def test_correct_working_is_not_affected() -> None:
    # Diagnosis only runs on incorrect equations; correct ones are never passed in.
    with pytest.raises(AssertionError, match="not an incorrect step"):
        run("q_sle_001", "x + 2y = 5")


# --- Practice API -------------------------------------------------------------------------------
def _start(client: TestClient, question_id: str) -> str:
    response = client.post(
        f"{API}/practice/attempts", json={"student_id": "stu_demo_ali", "question_id": question_id}
    )
    assert response.status_code == 201, response.text
    return response.json()["attempt_id"]


def _step(client: TestClient, attempt_id: str, index: int, expression: str) -> StepCheckResult:
    response = client.post(
        f"{API}/practice/attempts/{attempt_id}/steps",
        json={"step_index": index, "expression": expression},
    )
    assert response.status_code == 200, response.text
    return StepCheckResult.model_validate(response.json())


def test_rule_diagnosis_is_returned_and_stored(client: TestClient) -> None:
    attempt_id = _start(client, "q_sle_002")
    result = _step(client, attempt_id, 0, "4x + 4y = 4")  # not a seeded example
    assert result.verdict == "incorrect"
    assert result.misconception is not None
    assert result.misconception.misconception_id == "misc_sle_inconsistent_operation"
    assert result.misconception.confidence == 0.75
    assert result.diagnosis is not None
    assert result.diagnosis.category == "inconsistent_operation"
    assert result.diagnosis.rule == "different_operation_each_side"
    assert result.diagnosis.source_expressions == ["3*x + 2*y = 12", "x + 2*y = 8"]
    assert result.diagnosis.prerequisite_gap is False
    assert result.diagnosis.model_version == "a05-rules-v1"

    stored = Attempt.model_validate(client.get(f"{API}/practice/attempts/{attempt_id}").json())
    assert stored.steps[0].result == result


def test_known_mistake_keeps_its_confidence_and_gets_a_category(client: TestClient) -> None:
    attempt_id = _start(client, "q_sle_001")
    result = _step(client, attempt_id, 0, "3x + 2y = 9")
    assert result.misconception is not None and result.misconception.confidence == 0.9
    assert result.diagnosis is not None
    assert (result.diagnosis.category, result.diagnosis.rule) == ("sign_error", "known_mistake")


def test_prerequisite_gap_is_flagged_and_shows_in_evidence(client: TestClient) -> None:
    attempt_id = _start(client, "q_sle_001")
    _step(client, attempt_id, 0, "3x = 9")
    _step(client, attempt_id, 1, "x = 3")
    _step(client, attempt_id, 2, "3 - y = 2")
    result = _step(client, attempt_id, 3, "-y = 2 + 3")
    assert result.diagnosis is not None and result.diagnosis.prerequisite_gap is True
    assert result.diagnosis.category == "inverse_operation"
    assert "3 - y = 2" in result.diagnosis.source_expressions
    assert result.misconception is not None
    assert result.misconception.misconception_id == "misc_leq_term_moved_without_sign_change"

    evidence = client.get(
        f"{API}/students/stu_demo_ali/topics/topic_simultaneous_linear_equations/evidence"
    ).json()
    assert [m["misconception_id"] for m in evidence["misconceptions"]] == [
        "misc_leq_term_moved_without_sign_change"
    ]


def test_deferred_step_has_no_misconception(client: TestClient) -> None:
    attempt_id = _start(client, "q_sle_001")
    result = _step(client, attempt_id, 0, "x + y = 1")
    assert result.misconception is None
    assert result.diagnosis is not None and result.diagnosis.category == "unclassified"
    assert result.diagnosis.deferred_reason


@pytest.mark.parametrize("expression", ["3x = 9", "x^2 = 9", "hello"])
def test_steps_that_are_not_incorrect_have_no_diagnosis(client: TestClient, expression) -> None:
    attempt_id = _start(client, "q_sle_001")
    assert _step(client, attempt_id, 0, expression).diagnosis is None


def test_database_seeded_before_a05_still_works(client: TestClient) -> None:
    """Old local databases have question references without given_equations."""
    from app.db.models import QuestionRow

    with client.app.state.session_factory() as db:
        row = db.get(QuestionRow, "q_sle_002")
        row.reference = {k: v for k, v in row.reference.items() if k != "given_equations"}
        db.commit()
    attempt_id = _start(client, "q_sle_002")
    result = _step(client, attempt_id, 0, "4x + 4y = 4")
    assert result.verdict == "incorrect"
    assert result.diagnosis is not None and result.diagnosis.category == "unclassified"

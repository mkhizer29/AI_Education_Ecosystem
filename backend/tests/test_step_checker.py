"""P13 step checker: verdicts, misconception matching, input safety (pure unit tests)."""

import json
import time

import pytest
from sympy import Symbol

from app.contracts.curriculum import QuestionReference
from app.core.config import REPO_ROOT
from app.domains.learning.step_checker import (
    UnsupportedStep,
    check_step,
    equivalent,
    is_valid_example,
    parse_step,
    same_step,
    solution_values,
    solved_variables,
)

VARS = ["x", "y"]
_QUESTIONS = {
    q["question_id"]: QuestionReference.model_validate(q["reference"])
    for q in json.loads((REPO_ROOT / "backend/seed/curriculum.json").read_text("utf-8"))[
        "questions"
    ]
}


def check(question_id: str, text: str):
    return check_step(text, VARS, _QUESTIONS[question_id])


@pytest.mark.parametrize("question_id", sorted(_QUESTIONS))
def test_every_reference_step_is_correct(question_id: str) -> None:
    for step in _QUESTIONS[question_id].reference_steps:
        outcome = check(question_id, step.expression)
        assert outcome.verdict == "correct", step.expression
        assert outcome.method == "symbolic"
        assert outcome.confidence == 1.0


@pytest.mark.parametrize(
    "text",
    [
        "3x = 9",  # implicit multiplication
        "3*x=9",
        "9 = 3*x",  # sides swapped
        "6x = 18",  # scaled
        "2x + y = 7",  # an original equation
        "x - y = 2",
        "3(x - 1) = 6",  # brackets
        "x = 0.5 * 6",  # decimals
        "X = 3",  # case-insensitive
        "x = 3, y = 1",
        "x = 3; y = 1",
        "x = 3 and y = 1",
        "x = 3,",  # trailing separator tolerated
        "3 − y = 2",  # unicode minus
    ],
)
def test_valid_steps_are_correct(text: str) -> None:
    assert check("q_sle_001", text).verdict == "correct"


@pytest.mark.parametrize("text", ["x = 4", "3*x = 10", "0 = 5", "x + y = 5", "x^2 = 4"])
def test_steps_false_at_the_solution_are_incorrect(text: str) -> None:
    outcome = check("q_sle_001", text)
    assert outcome.verdict == "incorrect"
    assert outcome.confidence == 1.0
    assert outcome.feedback and "3" not in outcome.feedback  # never hints at the answer


@pytest.mark.parametrize("text", ["x^2 = 9", "x*y = 3", "xy = 3", "x/y = 3"])
def test_true_nonlinear_steps_are_uncertain(text: str) -> None:
    outcome = check("q_sle_001", text)
    assert outcome.verdict == "uncertain"
    assert 0 < outcome.confidence < 1


@pytest.mark.parametrize(
    ("question_id", "text", "misconception_id"),
    [
        ("q_sle_001", "3*x + 2*y = 9", "misc_sle_sign_error_negative_term"),
        ("q_sle_001", "6x + 4y = 18", "misc_sle_sign_error_negative_term"),  # scaled example
        ("q_sle_002", "2x = 20", "misc_sle_inconsistent_operation"),
        ("q_sle_003", "9x - 3y = 3", "misc_sle_partial_scaling"),
    ],
)
def test_known_mistakes_are_matched(question_id: str, text: str, misconception_id: str) -> None:
    outcome = check(question_id, text)
    assert outcome.verdict == "incorrect"
    assert outcome.misconception_id == misconception_id
    assert outcome.misconception_confidence == pytest.approx(0.9)


def test_unrecognised_mistake_has_no_misconception() -> None:
    outcome = check("q_sle_001", "x = 5")
    assert outcome.verdict == "incorrect"
    assert outcome.misconception_id is None


def test_one_wrong_equation_makes_the_step_incorrect() -> None:
    assert check("q_sle_001", "x = 3, y = 2").verdict == "incorrect"


@pytest.mark.parametrize(
    "text",
    [
        "",
        "   ",
        "x",  # no equation
        "x = 3 = 3",
        "= 3",
        "x = ",
        "a + b = 3",  # unknown letters
        "x = 1/0",  # division by zero
        "x = 3,, y = 1",
        "__import__('os').system('echo hi') = 1",  # code injection
        "x.subs = 2",
        "lambda: 1 = 1",
        "x = [1]",
        "9^99^99 = x",  # chained power (huge integer)
        "x^999 = 1",  # exponent too large
        "x^y = 1",  # non-numeric exponent
        "((x+y)^99)^99 = 1",  # bracketed power of a power
        "(x+y+1)^99*(x-y+2)^99 = 1",
        "x = 2^(9)^(9)",
        "x = 2* *99* *99",  # spaced ** is still a power in Python
        "(x+y)^5 * (x-y)^5 * x = 1",  # degree 11
        "x^(1/2) = 1",
        "2^x = 8",
        "abs(0-3) = x",  # builtins are not reachable
        "y = 0x1",  # hex literal
        "3x +* 2 = 1",
    ],
)
def test_unsupported_inputs(text: str) -> None:
    outcome = check("q_sle_001", text)
    assert outcome.verdict == "unsupported"
    assert outcome.method == "none"
    assert outcome.confidence is None
    assert outcome.feedback


def test_hostile_inputs_are_fast() -> None:
    start = time.perf_counter()
    for text in ["((9^99)^99)^99 = x", "9" * 400 + "x = 1", "(" * 200 + "x" + ")" * 200 + " = 3"]:
        check("q_sle_001", text)
    assert time.perf_counter() - start < 5


def test_parse_step_raises_with_student_facing_message() -> None:
    with pytest.raises(UnsupportedStep, match="x, y"):
        parse_step("z = 1", VARS)


def test_solved_variables() -> None:
    assert solved_variables(parse_step("x = 3", VARS)) == {"x"}
    assert solved_variables(parse_step("3 = y", VARS)) == {"y"}
    assert solved_variables(parse_step("x = 3, y = 1", VARS)) == {"x", "y"}
    assert solved_variables(parse_step("3*x = 9", VARS)) == set()
    assert solved_variables(parse_step("x = y", VARS)) == set()


def test_equivalent_up_to_scaling() -> None:
    symbols = [Symbol("x"), Symbol("y")]
    (a,) = parse_step("3x + 2y = 9", VARS)
    (b,) = parse_step("-6x - 4y = -18", VARS)
    (c,) = parse_step("3x + 2y = 10", VARS)
    (zero,) = parse_step("0 = 0", VARS)
    assert equivalent(a, b, symbols)
    assert not equivalent(a, c, symbols)
    assert not equivalent(a, zero, symbols)
    assert equivalent(zero, zero, symbols)


def test_is_valid_example() -> None:
    solution = solution_values(_QUESTIONS["q_sle_001"])
    assert is_valid_example("x = 3", VARS, solution)
    assert not is_valid_example("3*x + 2*y = 9", VARS, solution)
    assert not is_valid_example("not maths", VARS, solution)


def test_same_step_distinguishes_answers_from_working() -> None:
    symbols = [Symbol("x"), Symbol("y")]
    (answer,) = parse_step("x = 3", VARS)
    (working,) = parse_step("3x = 9", VARS)
    (swapped,) = parse_step("3 = x", VARS)
    assert equivalent(answer, working, symbols)
    assert not same_step(answer, working, symbols)
    assert same_step(answer, swapped, symbols)


@pytest.mark.parametrize("text", ["1 = 1", "x = x", "6 - 3 = 3", "x^0 = 1", "x = 3, 0 = 0"])
def test_always_true_steps_are_uncertain(text: str) -> None:
    outcome = check("q_sle_001", text)
    assert outcome.verdict == "uncertain"
    assert "always true" in outcome.feedback


def test_zero_coefficient_is_not_hex() -> None:
    assert check("q_sle_001", "0x + y = 1").verdict == "correct"


def test_bounded_powers_are_still_checked() -> None:
    assert check("q_sle_001", "(x - 2)^10 = 1").verdict == "uncertain"
    assert check("q_sle_001", "x^2 + x^2 + x^2 + x^2 = 1").verdict == "incorrect"
    assert check("q_sle_001", "x = 2**3").verdict == "incorrect"


def test_attack_inputs_are_rejected_quickly() -> None:
    start = time.perf_counter()
    for text in ["((x+y)^99)^99 = 1", "(x+y)^10*(x+y)^10*(x+y)^10 = 1", "x = 2* *99* *99"]:
        assert check("q_sle_001", text).verdict == "unsupported"
    assert time.perf_counter() - start < 1


def test_uppercase_answer_variables() -> None:
    reference = _QUESTIONS["q_sle_001"].model_copy(update={"final_answer": {"X": "3", "Y": "1"}})
    outcome = check_step("x = 3, Y = 1", ["X", "Y"], reference)
    assert outcome.verdict == "correct"
    assert solved_variables(outcome.equations) == {"X", "Y"}

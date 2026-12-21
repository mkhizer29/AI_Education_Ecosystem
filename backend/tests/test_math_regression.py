"""S07 — maths correctness: the checkers compared with independent exact arithmetic.

Expected answers are worked out here with fractions, never with the code under test. Cases are
random but seeded, so a failure can be repeated.
"""

import re
from fractions import Fraction
from random import Random

import pytest

from app.contracts.curriculum import QuestionReference
from app.db.seed import load_seed_files
from app.domains.learning import step_checker
from app.domains.learning.step_checker import UnsupportedStep
from app.domains.tutor.topics import sle

VARIABLES = ["x", "y"]
CASES = 120


def system(rng: Random):
    """Two independent equations with a known integer solution."""
    while True:
        x, y = rng.randint(-9, 9), rng.randint(-9, 9)
        a, b, d, e = (rng.choice([n for n in range(-6, 7) if n]) for _ in range(4))
        if a * e - b * d:
            return (x, y), (a, b, a * x + b * y), (d, e, d * x + e * y)


def show(eq, rng: Random) -> str:
    a, b, c = eq
    text = f"{a}x {'+' if b >= 0 else '-'} {abs(b)}y = {c}"
    return rng.choice([text, text.replace(" ", ""), text.replace("x", "*x").replace("y", "*y")])


def reference(solution) -> QuestionReference:
    return QuestionReference.model_validate(
        {
            "final_answer": {"x": str(solution[0]), "y": str(solution[1])},
            "reference_steps": [
                {"index": 0, "expression": f"x = {solution[0]}", "explanation": "x"}
            ],
            "known_mistakes": [],
        }
    )


def verdict(expression: str, solution) -> str:
    return step_checker.check_step(expression, VARIABLES, reference(solution)).verdict


@pytest.mark.parametrize("seed", range(CASES))
def test_random_valid_and_invalid_steps(seed: int) -> None:
    rng = Random(seed)
    (x, y), one, two = system(rng)
    k, m = (rng.choice([n for n in range(-4, 5) if n]) for _ in range(2))
    combined = tuple(k * p + m * q for p, q in zip(one, two, strict=True))
    for equation in (one, two, combined):
        if combined[:2] == (0, 0) and equation == combined:
            continue
        assert verdict(show(equation, rng), (x, y)) == "correct", equation
        wrong = (*equation[:2], equation[2] + rng.choice([-3, -1, 1, 2]))
        assert verdict(show(wrong, rng), (x, y)) == "incorrect", wrong
    assert verdict(f"x = {x}", (x, y)) == "correct"
    assert verdict(f"y = {y + 1}", (x, y)) == "incorrect"
    assert verdict(f"x = {x}, y = {y}", (x, y)) == "correct"
    assert verdict(f"x = {x}, y = {y - 1}", (x, y)) == "incorrect"
    half = Fraction(one[2], 2)
    halved = f"({one[0]}x + {one[1]}y)/2 = {half.numerator}/{half.denominator}"
    assert verdict(halved.replace("+ -", "- "), (x, y)) == "correct"


@pytest.mark.parametrize(
    "expression",
    [
        "__import__('os').system('echo hi')",
        "x = exec('1')",
        "x = (lambda: 1)()",
        "x.__class__ = 1",
        "x = 9**9**9**9",
        "x = 2^99999999",
        "x = " + "(" * 400 + "1" + ")" * 400,
        "x = 1/0",
        "x = [1]",
        "x = 'a'",
        "x == 3",
        "x = 3 = 3",
        "z = 3",
        "x = 1e999",
        "x = ∞",
        "",
        "=",
        "\x00",
    ],
)
def test_dangerous_or_unreadable_input_is_refused_quickly(expression: str) -> None:
    try:
        result = step_checker.check_step(expression, VARIABLES, reference((3, 1))).verdict
    except UnsupportedStep:
        result = "unsupported"
    assert result in ("unsupported", "incorrect", "uncertain")


def _linear_value(side: str, answer: dict[str, Fraction]) -> Fraction:
    """Value of a linear expression such as `5x - 7` or `2x + 3y` at the given answer."""
    total = Fraction(0)
    for sign, number, variable in re.findall(r"([+-]?)\s*(\d*)([xy]?)", side.replace(" ", "")):
        if not number and not variable:
            continue
        value = int(number or 1) * (answer[variable] if variable else 1)
        total += -value if sign == "-" else value
    return total


def test_every_seeded_question_is_consistent() -> None:
    """Each answer satisfies the question's equations, and every reference step is really true."""
    _, curriculum = load_seed_files()
    for q in curriculum.questions:
        answer = {k: Fraction(v) for k, v in q.reference.final_answer.items()}
        equations = re.findall(r"[-\dxy+ ]+=[-\dxy+ ]+?(?= and |\.$)", q.prompt)
        assert len(equations) == len(q.answer_variables), q.question_id
        for equation in equations:
            left, right = equation.split("=")
            assert _linear_value(left, answer) == _linear_value(right, answer), (
                q.question_id,
                equation,
            )
        for step in q.reference.reference_steps:
            result = step_checker.check_step(step.expression, q.answer_variables, q.reference)
            assert result.verdict == "correct", (q.question_id, step.expression)
        for mistake in q.reference.known_mistakes:
            result = step_checker.check_step(mistake.example_step, q.answer_variables, q.reference)
            incomplete = mistake.misconception_id.endswith("incomplete_solution")
            assert result.verdict == ("correct" if incomplete else "incorrect"), q.question_id


# --- The adaptive tutor's generated questions --------------------------------------------------

PACK = next(
    v()
    for v in vars(sle).values()
    if isinstance(v, type)
    and hasattr(v, "assess")
    and hasattr(v, "make_question")
    and v.__module__ == sle.__name__
)
UNITS = [u.unit_id for u in PACK.units()]


def solution_of(key: dict) -> tuple[Fraction, Fraction] | None:
    """Solve the two equations in a generated question's key with Cramer's rule."""
    if not {"e1", "e2"} <= key.keys():
        return None
    a, b, c = (Fraction(v) for v in key["e1"])
    d, e, f = (Fraction(v) for v in key["e2"])
    det = a * e - b * d
    return ((c * e - b * f) / det, (a * f - c * d) / det) if det else None


@pytest.mark.parametrize("unit", UNITS)
@pytest.mark.parametrize("difficulty", ["easy", "medium", "hard"])
def test_generated_questions_mark_their_own_answer_correctly(unit: str, difficulty: str) -> None:
    solved = 0
    for seed in range(30):
        q = PACK.make_question(unit, difficulty, Random(f"{unit}{difficulty}{seed}"), None)
        assert q.prompt and q.hints and q.worked.text
        solution = solution_of(q.key)
        if q.answer_format == "values" and solution:
            x, y = solution
            right = PACK.assess(q, f"x = {x}, y = {y}")
            assert right.verdict == "correct", (q.prompt, x, y, right)
            wrong = PACK.assess(q, f"x = {x + 1}, y = {y + 2}")
            assert wrong.verdict != "correct", (q.prompt, x + 1, y + 2)
            solved += 1
    if unit.endswith("full_solve"):
        assert solved == 30


def test_yes_no_questions_agree_with_substitution() -> None:
    unit = next(u for u in UNITS if "meaning" in u)
    for seed in range(60):
        q = PACK.make_question(unit, "medium", Random(seed), None)
        answer = q.key["answer"]
        numbers = re.findall(r"-?\d+", str(q.key.get("point") or q.key.get("pair") or ""))
        assert answer in ("yes", "no")
        assert PACK.assess(q, answer).verdict == "correct", q.prompt
        assert PACK.assess(q, "no" if answer == "yes" else "yes").verdict == "incorrect", q.prompt
        if len(numbers) == 2 and {"e1", "e2"} <= q.key.keys():
            x, y = map(Fraction, numbers)
            true = all(
                Fraction(e[0]) * x + Fraction(e[1]) * y == Fraction(e[2])
                for e in (q.key["e1"], q.key["e2"])
            )
            assert answer == ("yes" if true else "no"), q.prompt

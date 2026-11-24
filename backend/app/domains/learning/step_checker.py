"""Typed mathematical step checking (P13). Pure functions: no database, no network.

Accepted input (`input_format: "plain"`), one step per submission:

* One equation, or several separated by `,`, `;` or the word `and` (e.g. `x = 3, y = 1`).
* Operators `+ - * / ^` (or `**`), parentheses, integers and decimals.
* Implicit multiplication between numbers and letters: `3x`, `2(x + y)`, `xy`.
* Only the question's answer variables (case-insensitive). Anything else is `unsupported`.

How a verdict is reached (prototype questions are linear systems with a unique solution):

* A step is evaluated at the reference solution. If it is false there, it cannot follow from
  the question's equations -> `incorrect` (certain).
* A *linear* step that is true at the unique solution is a linear combination of the original
  equations, i.e. a valid consequence -> `correct` (certain).
* A *non-linear* step that is true at the solution may still not follow -> `uncertain`.

Student input reaches SymPy's parser, which evaluates Python, so it is restricted to a strict
character/identifier whitelist first and exponents are bounded to keep evaluation cheap.
"""

import re
from dataclasses import dataclass, field

import sympy
from sympy import Basic, Expr, Matrix, Poly, Pow, Rational, Symbol, nan, oo, sympify, zoo
from sympy.parsing.sympy_parser import (
    convert_xor,
    implicit_multiplication_application,
    parse_expr,
    rationalize,
    standard_transformations,
)

from app.contracts.curriculum import KnownMistake, QuestionReference

_TRANSFORMATIONS = (
    *standard_transformations,
    implicit_multiplication_application,
    convert_xor,
    rationalize,
)
# parse_expr evaluates Python. With the character/identifier whitelist below, these are the
# only names the generated code can reach (no builtins, no other SymPy functions).
_PARSER_GLOBALS = {
    name: getattr(sympy, name)
    for name in ("Integer", "Float", "Rational", "Symbol", "Add", "Mul", "Pow")
}
_ALLOWED_CHARS = re.compile(r"^[0-9a-z\s+\-*/^().=,;]+$")
_SEPARATORS = re.compile(r"[,;]|\band\b")
_WORD = re.compile(r"[a-z]+")
_DIGIT_THEN_LETTER = re.compile(r"(?<=\d)(?=[a-z])")  # "3x" -> "3*x"; also defuses "0x1" (hex)
_UNICODE_REPLACEMENTS = {"−": "-", "–": "-", "×": "*", "·": "*", "÷": "/", "**": "^"}

# Evaluation cost bounds, checked on the *unevaluated* expression tree before SymPy evaluates
# or expands anything (e.g. `((x+y)^99)^99` or `2^(99^99)` would otherwise hang a worker).
MAX_EXPONENT = 10
MAX_DEGREE = 10
MAX_EXPONENT_PRODUCT = 1000

MISCONCEPTION_MATCH_CONFIDENCE = 0.9
UNCERTAIN_CONFIDENCE = 0.5

FORMAT_HELP = "Write the step as an equation, for example 3*x + 2*y = 12 or x = 2."
POWER_HELP = f"Powers must be whole numbers up to {MAX_EXPONENT}, for example x^2."


class UnsupportedStep(ValueError):
    """The input is not in a form the checker handles. The message is student-facing."""


@dataclass(frozen=True)
class Equation:
    """One parsed equation, stored as `lhs - rhs` (so the equation is `expr = 0`)."""

    expr: Expr
    lhs: Expr
    rhs: Expr


@dataclass(frozen=True)
class CheckOutcome:
    verdict: str  # StepVerdict
    confidence: float | None
    feedback: str | None
    method: str  # "symbolic" | "none"
    equations: list[Equation] = field(default_factory=list)
    misconception_id: str | None = None
    misconception_confidence: float | None = None


# --------------------------------------------------------------------------------------------
# Parsing
# --------------------------------------------------------------------------------------------
def _normalise(text: str) -> str:
    for src, dst in _UNICODE_REPLACEMENTS.items():
        text = text.replace(src, dst)
    return text.strip().lower()


def _check_identifiers(text: str, names: set[str]) -> None:
    single_letters = {n for n in names if len(n) == 1}
    for word in _WORD.findall(text):
        if word == "and" or word in names:
            continue
        # Implicit multiplication of single-letter unknowns, e.g. "xy".
        if single_letters and all(ch in single_letters for ch in word):
            continue
        listed = ", ".join(sorted(names))
        raise UnsupportedStep(f"Use only the unknowns {listed} and numbers. {FORMAT_HELP}")


def _cost(node: Basic) -> tuple[int, int]:
    """(polynomial degree bound, product of nested exponents) of an unevaluated expression.
    Raises UnsupportedStep for exponents that are not small whole numbers."""
    if isinstance(node, Symbol):
        return 1, 1
    if not node.args:
        return 0, 1
    if isinstance(node, Pow):
        base, exponent = node.args
        exp_degree, exp_product = _cost(exponent)
        if exp_degree or exp_product > 1:  # x^y, 2^(3^2): exponent must be a plain number
            raise UnsupportedStep(POWER_HELP)
        value = sympify(exponent)
        if not value.is_Integer or abs(int(value)) > MAX_EXPONENT:
            raise UnsupportedStep(POWER_HELP)
        degree, product = _cost(base)
        return degree * abs(int(value)), product * max(abs(int(value)), 1)
    costs = [_cost(arg) for arg in node.args]
    product = max(p for _, p in costs)
    if isinstance(node, sympy.Mul):
        return sum(d for d, _ in costs), product
    return max(d for d, _ in costs), product


def _parse_side(side: str, symbols: dict[str, Symbol]) -> Expr:
    if not side.strip():
        raise UnsupportedStep(f"Both sides of '=' need something on them. {FORMAT_HELP}")

    def parse(evaluate: bool) -> Basic:
        return parse_expr(
            side,
            local_dict=dict(symbols),
            global_dict=dict(_PARSER_GLOBALS),
            transformations=_TRANSFORMATIONS,
            evaluate=evaluate,
        )

    try:
        degree, product = _cost(parse(evaluate=False))
        if degree > MAX_DEGREE or product > MAX_EXPONENT_PRODUCT:
            raise UnsupportedStep(f"That expression is too large to check. {POWER_HELP}")
        expr = parse(evaluate=True)
    except UnsupportedStep:
        raise
    except Exception as exc:  # SymPy raises many types (SyntaxError, TokenError, TypeError...)
        raise UnsupportedStep(f"I couldn't read '{side.strip()}'. {FORMAT_HELP}") from exc
    if not isinstance(expr, Expr) or expr.has(zoo, oo, -oo, nan):
        raise UnsupportedStep(f"'{side.strip()}' is not a valid value (division by zero?).")
    if not expr.free_symbols <= set(symbols.values()):
        raise UnsupportedStep(f"I couldn't read '{side.strip()}'. {FORMAT_HELP}")
    return expr


def parse_step(text: str, variables: list[str]) -> list[Equation]:
    """Parse a `plain` step into equations. Raises `UnsupportedStep` with student-facing text.

    Input is matched case-insensitively; the returned symbols use the question's own names."""
    text = _normalise(text).rstrip(",;").strip()
    if not text:
        raise UnsupportedStep(FORMAT_HELP)
    if not _ALLOWED_CHARS.match(text):
        raise UnsupportedStep(
            f"Use only numbers, the unknowns, + - * / ^ and brackets. {FORMAT_HELP}"
        )
    if re.search(r"\*\s*\*", text):  # "x* *2" would otherwise reach Python as a power
        raise UnsupportedStep(POWER_HELP)
    symbols = {v.lower(): Symbol(v) for v in variables}
    _check_identifiers(text, set(symbols))
    text = _DIGIT_THEN_LETTER.sub("*", text)

    equations: list[Equation] = []
    for part in _SEPARATORS.split(text):
        if not part.strip():
            raise UnsupportedStep("Separate equations with a comma, e.g. x = 1, y = 2.")
        sides = part.split("=")
        if len(sides) != 2:
            raise UnsupportedStep(f"Each equation needs exactly one '='. {FORMAT_HELP}")
        lhs, rhs = (_parse_side(s, symbols) for s in sides)
        equations.append(Equation(expr=(lhs - rhs).expand(), lhs=lhs, rhs=rhs))
    return equations


# --------------------------------------------------------------------------------------------
# Analysis helpers
# --------------------------------------------------------------------------------------------
def solution_values(reference: QuestionReference) -> dict[Symbol, Expr]:
    return {Symbol(var): Rational(value) for var, value in reference.final_answer.items()}


def _is_linear(expr: Expr, symbols: list[Symbol]) -> bool:
    if not expr.free_symbols:
        return True
    if not expr.is_polynomial(*symbols):
        return False
    return Poly(expr, *symbols).total_degree() <= 1


def _holds_at(expr: Expr, solution: dict[Symbol, Expr]) -> bool:
    return sympify(expr.subs(solution)).simplify() == 0


def _coefficient_vector(expr: Expr, symbols: list[Symbol]) -> list[Expr]:
    poly = Poly(expr, *symbols)
    return [poly.coeff_monomial(s) for s in symbols] + [poly.coeff_monomial(1)]


def equivalent(a: Equation, b: Equation, symbols: list[Symbol]) -> bool:
    """True if the two equations have the same solution set (equal up to a non-zero factor)."""
    if _is_linear(a.expr, symbols) and _is_linear(b.expr, symbols):
        va, vb = _coefficient_vector(a.expr, symbols), _coefficient_vector(b.expr, symbols)
        if not any(va) or not any(vb):
            return not any(va) and not any(vb)
        return Matrix([va, vb]).rank() == 1
    return (a.expr - b.expr).expand() == 0 or (a.expr + b.expr).expand() == 0


def solved_variable(eq: Equation) -> str | None:
    """Name of the unknown this equation states explicitly (`x = 3` or `3 = x`), else None."""
    for side, other in ((eq.lhs, eq.rhs), (eq.rhs, eq.lhs)):
        if isinstance(side, Symbol) and not other.free_symbols:
            return side.name
    return None


def solved_variables(equations: list[Equation]) -> set[str]:
    return {name for eq in equations if (name := solved_variable(eq)) is not None}


def same_step(a: Equation, b: Equation, symbols: list[Symbol]) -> bool:
    """Equivalent *and* the same kind of step: `x = 3` (an answer) is not the same step as
    `3*x = 9` (working), although both have the same solution set."""
    return solved_variable(a) == solved_variable(b) and equivalent(a, b, symbols)


def is_valid_example(example: str, variables: list[str], solution: dict[Symbol, Expr]) -> bool:
    """True for a known-mistake example that is itself a valid step (a "stopped too early"
    mistake such as `x = 3`), which can only be detected when the attempt is completed."""
    try:
        return all(_holds_at(eq.expr, solution) for eq in parse_step(example, variables))
    except UnsupportedStep:
        return False


def match_known_mistake(
    equations: list[Equation],
    mistakes: list[KnownMistake],
    variables: list[str],
) -> KnownMistake | None:
    """The first known mistake whose example step is the same step as one of `equations`."""
    symbols = [Symbol(v) for v in variables]
    for mistake in mistakes:
        try:
            examples = parse_step(mistake.example_step, variables)
        except UnsupportedStep:
            continue  # bad seed content must not break checking
        if any(same_step(e, s, symbols) for e in examples for s in equations):
            return mistake
    return None


# --------------------------------------------------------------------------------------------
# Public entry point
# --------------------------------------------------------------------------------------------
def check_step(text: str, variables: list[str], reference: QuestionReference) -> CheckOutcome:
    """Check one submitted step against the question's reference solution."""
    try:
        equations = parse_step(text, variables)
    except UnsupportedStep as exc:
        return CheckOutcome("unsupported", None, str(exc), "none")

    symbols = [Symbol(v) for v in variables]
    solution = solution_values(reference)
    verdicts = []
    for eq in equations:
        if not _holds_at(eq.expr, solution):
            verdicts.append("incorrect")
        elif eq.expr == 0:  # always true (`1 = 1`, `x = x`): valid but no progress
            verdicts.append("trivial")
        elif _is_linear(eq.expr, symbols):
            verdicts.append("correct")
        else:
            verdicts.append("uncertain")

    if "incorrect" in verdicts:
        wrong = [eq for eq, v in zip(equations, verdicts, strict=True) if v == "incorrect"]
        mistake = match_known_mistake(wrong, reference.known_mistakes, variables)
        return CheckOutcome(
            "incorrect",
            1.0,
            "This step doesn't follow from the equations. Check your working, or ask for a hint.",
            "symbolic",
            equations,
            mistake.misconception_id if mistake else None,
            MISCONCEPTION_MATCH_CONFIDENCE if mistake else None,
        )
    if "uncertain" in verdicts:
        return CheckOutcome(
            "uncertain",
            UNCERTAIN_CONFIDENCE,
            "I can't confirm this step. Try rewriting it as a linear equation, or carry on.",
            "symbolic",
            equations,
        )
    if "trivial" in verdicts:
        return CheckOutcome(
            "uncertain",
            UNCERTAIN_CONFIDENCE,
            "That is always true, so it doesn't move the solution forward. "
            "Write a step that works towards the unknowns.",
            "symbolic",
            equations,
        )
    return CheckOutcome("correct", 1.0, None, "symbolic", equations)

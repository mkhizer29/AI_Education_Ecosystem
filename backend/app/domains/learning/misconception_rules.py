"""Misconception rules for incorrect steps (A05). Pure functions: no database, no network.

The P13 checker decides *whether* a step is wrong. This module explains *how*, by replaying
common systematic mistakes ("buggy rules") on the equations the student was working from
(the question's given equations plus their own earlier correct steps) and checking whether
the student's step is what that mistake produces:

* term_moved_without_sign_change  -> inverse_operation (a prerequisite gap, one-unknown skill)
  `3x + 4 = 19` -> `3x = 19 + 4`
* combined_with_sign_error        -> sign_error
  `2x + y = 7`, `x - y = 2` -> `3x + 2y = 9` (the -y treated as +y while adding). Only
  negative terms with an unknown: a flipped constant is indistinguishable from the next rule.

The two-equation rules are not applied to a bare answer such as `x = 9`: with multipliers, a
combination fits almost any value by coincidence, so those steps are deferred (or, when the
student's own `a*x = c` step divides to the right unknown, an arithmetic slip).
* different_operation_each_side   -> inconsistent_operation
  `3x + 2y = 12`, `x + 2y = 8` -> `2x = 20` (left sides subtracted, right sides added)
* scaled_some_terms_only          -> partial_scaling
  `3x - y = 3` -> `9x - 3y = 3` (only the left-hand side multiplied by 3)
* constant_miscalculated          -> calculation_error (no misconception: an arithmetic slip)
  the unknowns' coefficients come out right, the number does not.

Only linear steps and linear working are analysed. Equations are compared as coefficient
vectors over (unknowns..., 1) using exact fractions. A structural rule matches when the
student's step is a non-zero multiple of the rule's result (they may have simplified it).
`scaled_some_terms_only` tries many scale factors, so it needs an exact match (up to sign)
to keep coincidences out. If several rules match, the explanation using the fewest source
equations wins (moving one term in one equation is simpler than combining two). When the
simplest explanations point at *different* misconceptions, or nothing matches, the step is
`unclassified`: deferring is preferred over a wrong label.

Confidences are fixed priors per rule (structural 0.75, exact 0.8, arithmetic 0.6), below a
seeded known-mistake match (0.9). They are heuristics to calibrate against labelled attempts,
not measured probabilities.
"""

from collections.abc import Iterator, Sequence
from dataclasses import dataclass, field
from fractions import Fraction
from itertools import combinations, permutations

from sympy import Add, Expr, Poly, Symbol

from app.domains.learning.step_checker import Equation

MODEL_VERSION = "a05-rules-v1"

Vector = tuple[Fraction, ...]  # coefficient of each unknown, then the constant: v . (x, y, 1) = 0

# Multipliers tried when combining two equations, and scale factors for partial scaling.
COMBINE_MULTIPLIERS = tuple(Fraction(s * k) for k in range(1, 6) for s in (1, -1))
SCALE_FACTORS = tuple(Fraction(s * k) for k in range(2, 13) for s in (1, -1)) + tuple(
    Fraction(1, k) for k in range(2, 13)
)


@dataclass(frozen=True)
class Rule:
    rule_id: str
    category: str  # ErrorCategory
    misconception_id: str | None
    confidence: float


RULES = {
    r.rule_id: r
    for r in (
        Rule(
            "term_moved_without_sign_change",
            "inverse_operation",
            "misc_leq_term_moved_without_sign_change",
            0.75,
        ),
        Rule("combined_with_sign_error", "sign_error", "misc_sle_sign_error_negative_term", 0.75),
        Rule(
            "different_operation_each_side",
            "inconsistent_operation",
            "misc_sle_inconsistent_operation",
            0.75,
        ),
        Rule("scaled_some_terms_only", "partial_scaling", "misc_sle_partial_scaling", 0.8),
        Rule("constant_miscalculated", "calculation_error", None, 0.6),
    )
}
CATEGORY_BY_MISCONCEPTION = {
    r.misconception_id: r.category for r in RULES.values() if r.misconception_id
}
KNOWN_MISTAKE_RULE = "known_mistake"


@dataclass(frozen=True)
class Diagnosis:
    category: str  # ErrorCategory
    rule_id: str | None  # None when deferred
    misconception_id: str | None
    confidence: float | None
    sources: tuple[str, ...] = ()
    candidate_misconception_ids: tuple[str, ...] = ()
    deferred_reason: str | None = None
    model_version: str = MODEL_VERSION


@dataclass(frozen=True)
class LinearForm:
    """A linear equation kept as its written terms (each a coefficient vector)."""

    text: str
    lhs: tuple[Vector, ...]
    rhs: tuple[Vector, ...]
    vector: Vector = field(init=False)

    def __post_init__(self) -> None:
        object.__setattr__(self, "vector", _sub(_sum(self.lhs), _sum(self.rhs)))

    @property
    def signed_terms(self) -> tuple[Vector, ...]:
        """Each term's contribution to `vector` (right-hand terms negated)."""
        return self.lhs + tuple(_scale(t, -1) for t in self.rhs)


# --------------------------------------------------------------------------------------------
# Vector helpers
# --------------------------------------------------------------------------------------------
def _add(a: Vector, b: Vector) -> Vector:
    return tuple(x + y for x, y in zip(a, b, strict=True))


def _sub(a: Vector, b: Vector) -> Vector:
    return tuple(x - y for x, y in zip(a, b, strict=True))


def _scale(a: Vector, k: Fraction | int) -> Vector:
    return tuple(x * k for x in a)


def _sum(vectors: Sequence[Vector]) -> Vector:
    total = tuple(Fraction(0) for _ in vectors[0])
    for v in vectors:
        total = _add(total, v)
    return total


def _parallel(a: Vector, b: Vector) -> bool:
    """Same equation up to a non-zero factor (both must be non-zero)."""
    if not any(a) or not any(b):
        return False
    n = len(a)
    return all(a[i] * b[j] == a[j] * b[i] for i in range(n) for j in range(i + 1, n))


def _same_up_to_sign(a: Vector, b: Vector) -> bool:
    return any(a) and (a == b or a == _scale(b, -1))


def _unknowns(v: Vector) -> Vector:
    return v[:-1]


def _to_vector(expr: Expr, symbols: list[Symbol]) -> Vector | None:
    if not expr.is_polynomial(*symbols):
        return None
    poly = Poly(expr, *symbols)
    if poly.total_degree() > 1:
        return None
    coeffs = [poly.coeff_monomial(s) for s in symbols] + [poly.coeff_monomial(1)]
    if not all(c.is_Rational for c in coeffs):
        return None
    return tuple(Fraction(int(c.p), int(c.q)) for c in coeffs)


def linear_form(text: str, eq: Equation, symbols: list[Symbol]) -> LinearForm | None:
    """None if any term is not linear in the unknowns."""
    sides = []
    for side in (eq.lhs, eq.rhs):
        terms = [_to_vector(t, symbols) for t in Add.make_args(side)]
        if any(t is None for t in terms):
            return None
        sides.append(tuple(t for t in terms if t is not None))
    return LinearForm(text, sides[0], sides[1])


# --------------------------------------------------------------------------------------------
# Buggy rules: each yields (rule_id, source texts, the equation that mistake produces)
# --------------------------------------------------------------------------------------------
Candidate = tuple[str, tuple[str, ...], Vector]


def _term_moved_without_sign_change(sources: Sequence[LinearForm]) -> Iterator[Candidate]:
    for f in sources:
        # Moving term t across should take it off both sides; keeping its sign instead shifts
        # the equation by 2t. Only from a side with more than one term.
        for side, sign in ((f.lhs, 1), (f.rhs, -1)):
            if len(side) < 2:
                continue
            for t in side:
                moved = _sub(f.vector, _scale(t, 2 * sign))
                yield "term_moved_without_sign_change", (f.text,), moved


def _combined_with_sign_error(sources: Sequence[LinearForm]) -> Iterator[Candidate]:
    for a, b in permutations(sources, 2):
        for side, sign in ((b.lhs, 1), (b.rhs, -1)):
            for t in side:
                # Only a *negative* term with an unknown, as written (the misconception);
                # a flipped constant is `different_operation_each_side`.
                if not any(c < 0 for c in _unknowns(t)):
                    continue
                flipped = _sub(b.vector, _scale(t, 2 * sign))  # that term treated as positive
                for k in COMBINE_MULTIPLIERS:
                    combined = _add(a.vector, _scale(flipped, k))
                    yield "combined_with_sign_error", (a.text, b.text), combined


def _different_operation_each_side(sources: Sequence[LinearForm]) -> Iterator[Candidate]:
    for a, b in permutations(sources, 2):
        for k in COMBINE_MULTIPLIERS:
            lhs = _add(_sum(a.lhs), _scale(_sum(b.lhs), k))
            rhs = _sub(_sum(a.rhs), _scale(_sum(b.rhs), k))  # the opposite operation
            yield "different_operation_each_side", (a.text, b.text), _sub(lhs, rhs)


def _scaled_some_terms_only(sources: Sequence[LinearForm]) -> Iterator[Candidate]:
    for f in sources:
        terms = f.signed_terms
        for size in range(1, len(terms)):  # proper, non-empty subsets of the terms
            for subset in combinations(terms, size):
                if not any(any(_unknowns(t)) for t in subset):
                    continue  # changing only numbers is arithmetic, not scaling an equation
                part = _sum(subset)
                for k in SCALE_FACTORS:
                    yield "scaled_some_terms_only", (f.text,), _add(f.vector, _scale(part, k - 1))


_SINGLE_SOURCE_RULES = (_term_moved_without_sign_change,)
_TWO_SOURCE_RULES = (_combined_with_sign_error, _different_operation_each_side)


def _is_bare_answer(form: LinearForm) -> bool:
    """`x = 9` / `9 = x`: one unknown on one side, a number on the other. Combining two
    equations with a multiplier lines up with almost any such answer by coincidence."""
    if len(form.lhs) != 1 or len(form.rhs) != 1:
        return False
    sides = (form.lhs[0], form.rhs[0])
    return any(
        [abs(c) for c in _unknowns(a) if c] == [1] and not any(_unknowns(b))
        for a, b in (sides, sides[::-1])
    )


def _valid_results(sources: Sequence[LinearForm]) -> Iterator[tuple[tuple[str, ...], Vector]]:
    """Correct one-step results: rearranging, combining two equations, and dividing an
    `a*x = c` equation through by `a`. Dividing anything else would make every wrong
    `x = value` look like an arithmetic slip, so it is not tried."""
    for f in sources:
        yield (f.text,), f.vector
        coefficients = [c for c in _unknowns(f.vector) if c]
        if len(coefficients) == 1 and len(f.lhs) == len(f.rhs) == 1:
            yield (f.text,), _scale(f.vector, 1 / coefficients[0])
    for a, b in permutations(sources, 2):
        for k in (1, -1):
            yield (a.text, b.text), _add(a.vector, _scale(b.vector, k))


# --------------------------------------------------------------------------------------------
# Public entry points
# --------------------------------------------------------------------------------------------
def _deferred(reason: str, candidates: Sequence[str] = ()) -> Diagnosis:
    return Diagnosis(
        "unclassified",
        None,
        None,
        None,
        candidate_misconception_ids=tuple(candidates),
        deferred_reason=reason,
    )


def from_known_mistake(misconception_id: str, example_step: str) -> Diagnosis:
    """Diagnosis for a step the P13 checker matched to a seeded known mistake."""
    return Diagnosis(
        CATEGORY_BY_MISCONCEPTION.get(misconception_id, "unclassified"),
        KNOWN_MISTAKE_RULE,
        misconception_id,
        None,  # the checker's own confidence applies
        sources=(example_step,),
    )


def diagnose(
    wrong: Sequence[Equation],
    working: Sequence[tuple[str, Sequence[Equation]]],
    variables: list[str],
) -> Diagnosis:
    """Classify the incorrect equations of a step.

    `working` is what the student could have derived the step from, as (text, equations):
    the question's given equations and the student's earlier correct steps.
    """
    symbols = [Symbol(v) for v in variables]
    student = [linear_form("", eq, symbols) for eq in wrong]
    if not student or any(s is None for s in student):
        return _deferred("Only linear steps are classified.")
    targets = [s.vector for s in student if s is not None]
    bare_answers_only = all(_is_bare_answer(s) for s in student if s is not None)

    sources: list[LinearForm] = []
    for text, equations in working:
        for eq in equations:
            form = linear_form(text, eq, symbols)
            if form is not None and all(form.vector != s.vector for s in sources):
                sources.append(form)
    if not sources:
        return _deferred("No linear working to compare the step with.")

    matches: dict[str, tuple[str, ...]] = {}  # rule_id -> sources of its first match
    rules = _SINGLE_SOURCE_RULES + (() if bare_answers_only else _TWO_SOURCE_RULES)
    for generate in rules:
        for rule_id, texts, v in generate(sources):
            if any(_parallel(t, v) for t in targets):
                matches[rule_id] = texts
                break
    for rule_id, texts, v in _scaled_some_terms_only(sources):
        if any(_same_up_to_sign(t, v) for t in targets):
            matches[rule_id] = texts
            break

    if matches:
        # Prefer the simplest explanation: one equation manipulated beats two combined.
        fewest = min(len(texts) for texts in matches.values())
        simplest = {r: texts for r, texts in matches.items() if len(texts) == fewest}
        misconceptions = sorted({RULES[r].misconception_id or "" for r in simplest})
        if len(misconceptions) > 1:
            return _deferred("The step fits more than one misconception.", misconceptions)
        rule_id, texts = next(iter(simplest.items()))
        rule = RULES[rule_id]
        return Diagnosis(rule.category, rule_id, rule.misconception_id, rule.confidence, texts)

    for texts, v in _valid_results(sources):
        if any(any(_unknowns(t)) and _same_up_to_sign(_unknowns(t), _unknowns(v)) for t in targets):
            rule = RULES["constant_miscalculated"]
            return Diagnosis(rule.category, rule.rule_id, None, rule.confidence, texts)
    return _deferred("No known mistake pattern fits this step.")

"""Reads a student's free-form reply ("I got 2x = 14", "x equals 3 and y equals 1", "yes", "-2")
into structured answer candidates. Pure functions, no I/O.

Parsing of the extracted maths reuses the P13 step checker's hardened parser (character and
identifier whitelist, bounded exponents), so nothing the student types is ever evaluated as code.
"""

import re
from dataclasses import dataclass, field
from fractions import Fraction

from sympy import Poly, Symbol

from app.domains.learning.step_checker import Equation, UnsupportedStep, parse_step

_SPOKEN = [
    (r"\bnegative\s+", "-"),
    (r"\bminus\b", "-"),
    (r"\bplus\b", "+"),
    (r"\b(?:times|multiplied by)\b", "*"),
    (r"\b(?:divided by|over)\b", "/"),
    (r"\bequals?\s+to\b|\bequals?\b|\bis equal to\b", "="),
]
_UNICODE = {"−": "-", "–": "-", "—": "-", "×": "*", "·": "*", "÷": "/", "＝": "="}
_NUMBER = r"\d+(?:\.\d+)?(?:\s*/\s*\d+(?:\.\d+)?)?"
_YES = re.compile(r"^\s*(?:yes|yeah|yep|yup|ya|haan|correct|true|it does|sure)\b", re.IGNORECASE)
_NO = re.compile(
    r"^\s*(?:no|nope|nah|nahi|false|incorrect|it doesn'?t|it does not|it isn'?t|not)\b",
    re.IGNORECASE,
)


@dataclass
class ExtractedAnswer:
    """What could be read from one student message."""

    equations: list[Equation] = field(default_factory=list)
    equation_texts: list[str] = field(default_factory=list)
    numbers: list[Fraction] = field(default_factory=list)
    yes_no: bool | None = None
    unsupported: str | None = None  # parser message when maths was present but unreadable

    @property
    def has_math(self) -> bool:
        return bool(self.equations or self.numbers)

    @property
    def is_empty(self) -> bool:
        return not self.has_math and self.yes_no is None


def normalise(text: str) -> str:
    out = text
    for src, dst in _UNICODE.items():
        out = out.replace(src, dst)
    out = out.lower()
    out = re.sub(r"\$+", " ", out)  # LaTeX dollars typed by keen students
    out = out.replace("\\times", "*").replace("\\cdot", "*")
    for pattern, repl in _SPOKEN:
        out = re.sub(pattern, f" {repl} ", out)
    out = re.sub(r"(?<![a-z'])([a-z])\s+is\s+(?=[-\d])", r"\1 = ", out)  # spoken "x is 3"
    return re.sub(r"\s+", " ", out).strip()


def _equation_regex(variables: list[str]) -> re.Pattern[str]:
    letters = "".join(sorted({v.lower() for v in variables})) or "xy"
    var = rf"(?<![a-z])[{letters}](?![a-z])"
    term = rf"(?:(?:{_NUMBER})\s*\*?\s*\(?\s*{var}\s*\)?|{var}|\(?\s*{_NUMBER}\s*\)?)"
    expr = rf"[-+]?\s*{term}(?:\s*[-+*/]\s*{term})*"
    return re.compile(rf"({expr})\s*=\s*({expr})")


def extract(text: str, variables: list[str]) -> ExtractedAnswer:
    """Find equations, bare numbers and yes/no in a reply. Never raises."""
    raw = normalise(text)
    result = ExtractedAnswer()
    if _YES.search(raw):
        result.yes_no = True
    elif _NO.search(raw):
        result.yes_no = False

    spans: list[tuple[int, int]] = []
    for match in _equation_regex(variables).finditer(raw):
        candidate = f"{match.group(1).strip()} = {match.group(2).strip()}"
        try:
            parsed = parse_step(candidate, variables)
        except UnsupportedStep as exc:
            result.unsupported = str(exc)
            continue
        result.equations.extend(parsed)
        result.equation_texts.append(candidate)
        spans.append(match.span())

    # Bare numbers outside any equation ("it's 3", "3 and 1").
    rest = list(raw)
    for start, end in spans:
        rest[start:end] = " " * (end - start)
    remaining = "".join(rest)
    for match in re.finditer(rf"(?<![\w.])(-\s*)?({_NUMBER})(?![\w.])", remaining):
        try:
            value = Fraction(match.group(2).replace(" ", ""))
        except (ValueError, ZeroDivisionError):
            continue
        result.numbers.append(-value if match.group(1) else value)
    return result


def linear_coefficients(eq: Equation, variables: list[str]) -> tuple[Fraction, ...] | None:
    """(a, b, ..., c) for `a*x + b*y + ... = c`, exact; None if not linear in the variables."""
    symbols = [Symbol(v) for v in variables]
    expr = eq.expr
    try:
        if expr.free_symbols and not expr.is_polynomial(*symbols):
            return None
        poly = Poly(expr, *symbols)
    except Exception:
        return None
    if poly.total_degree() > 1:
        return None
    coeffs = [Fraction(str(poly.coeff_monomial(s))) for s in symbols]
    constant = -Fraction(str(poly.coeff_monomial(1)))
    return (*coeffs, constant)


def solved_value(eq: Equation) -> tuple[str, Fraction] | None:
    """`x = 3` or `3 = x` -> ("x", 3); also `2x = 6` -> ("x", 3) for single-unknown equations."""
    free = eq.expr.free_symbols
    if len(free) != 1:
        return None
    (sym,) = free
    try:
        poly = Poly(eq.expr, sym)
    except Exception:
        return None
    if poly.degree() != 1:
        return None
    a, b = poly.all_coeffs()
    try:
        return sym.name, Fraction(str(-b / a))
    except (ValueError, ZeroDivisionError):
        return None


def proportional(u: tuple[Fraction, ...], v: tuple[Fraction, ...]) -> bool:
    """Same equation up to a non-zero factor (e.g. `x = 7` and `2x = 14`)."""
    if len(u) != len(v) or not any(u) or not any(v):
        return False
    pivot = next(i for i, value in enumerate(v) if value != 0)
    if u[pivot] == 0:
        return False
    k = u[pivot] / v[pivot]
    return all(a == k * b for a, b in zip(u, v, strict=True))

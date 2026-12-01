"""Topic pack: simultaneous linear equations (elimination method). The first interactive lesson.

Units (one idea each): what a solution means -> eliminate by adding -> back-substitution ->
eliminate by subtracting -> scaling an equation -> solve a full pair.

Answers are checked exactly (rational arithmetic on SymPy-parsed input). Wrong answers are
diagnosed by *simulating* each seeded misconception on the same numbers and checking whether the
student's answer matches the simulated mistake, e.g. a sign error, subtracting the left sides but
adding the right sides, multiplying only some terms, or stopping after one unknown.
"""

from fractions import Fraction
from itertools import combinations
from random import Random
from typing import Any

from app.domains.tutor import answers
from app.domains.tutor.topics.base import Assessment, Explanation, QuestionSpec, Unit

TOPIC_ID = "topic_simultaneous_linear_equations"

SIGN_ERROR = "misc_sle_sign_error_negative_term"
INCONSISTENT_OP = "misc_sle_inconsistent_operation"
PARTIAL_SCALING = "misc_sle_partial_scaling"
INCOMPLETE = "misc_sle_incomplete_solution"

C_ELIM = "concept_sle_elimination"
C_SCALE = "concept_sle_scaling"
C_BACK = "concept_sle_back_substitution"

U_MEANING = "unit_sle_solution_meaning"
U_ADD = "unit_sle_eliminate_by_adding"
U_BACK = "unit_sle_back_substitution"
U_SUB = "unit_sle_eliminate_by_subtracting"
U_SCALE = "unit_sle_scaling"
U_SOLVE = "unit_sle_full_solve"

XY = ["x", "y"]
Coeffs = tuple[Fraction, Fraction, Fraction]


# --- Formatting --------------------------------------------------------------------------------
def _num(v: Fraction | int) -> str:
    v = Fraction(v)
    return str(v.numerator) if v.denominator == 1 else f"{v.numerator}/{v.denominator}"


def _latex_num(v: Fraction | int) -> str:
    v = Fraction(v)
    if v.denominator == 1:
        return str(v.numerator)
    sign = "-" if v < 0 else ""
    return f"{sign}\\frac{{{abs(v.numerator)}}}{{{v.denominator}}}"


def _term(coef: Fraction | int, var: str, first: bool) -> str:
    coef = Fraction(coef)
    if coef == 0:
        return ""
    mag = abs(coef)
    body = var if mag == 1 else f"{_latex_num(mag)}{var}"
    if first:
        return f"-{body}" if coef < 0 else body
    return f" - {body}" if coef < 0 else f" + {body}"


def lin(a: Fraction | int, b: Fraction | int, c: Fraction | int) -> str:
    """LaTeX for a*x + b*y = c (zero terms omitted)."""
    left = _term(a, "x", True)
    left += _term(b, "y", not left)
    return f"{left or '0'} = {_latex_num(c)}"


def _say_num(v: Fraction | int) -> str:
    v = Fraction(v)
    text = (
        str(abs(v.numerator)) if v.denominator == 1 else f"{abs(v.numerator)} over {v.denominator}"
    )
    return f"negative {text}" if v < 0 else text


def lin_speech(a: Fraction | int, b: Fraction | int, c: Fraction | int) -> str:
    parts: list[str] = []
    for coef, var in ((Fraction(a), "x"), (Fraction(b), "y")):
        if coef == 0:
            continue
        mag = abs(coef)
        word = var if mag == 1 else f"{_say_num(mag)} {var}"
        if not parts:
            parts.append(f"minus {word}" if coef < 0 else word)
        else:
            parts.append(f"{'minus' if coef < 0 else 'plus'} {word}")
    return f"{' '.join(parts) or 'zero'} equals {_say_num(c)}"


def _solve(e1: Coeffs, e2: Coeffs) -> tuple[Fraction, Fraction] | None:
    (a1, b1, c1), (a2, b2, c2) = e1, e2
    det = a1 * b2 - a2 * b1
    if det == 0:
        return None
    return (c1 * b2 - c2 * b1) / det, (a1 * c2 - a2 * c1) / det


def _eq(a: int, b: int, x0: int, y0: int) -> Coeffs:
    return Fraction(a), Fraction(b), Fraction(a * x0 + b * y0)


def _plot(e1: Coeffs, e2: Coeffs, point: tuple[Fraction, Fraction] | None, title: str) -> dict:
    functions = []
    for a, b, c in (e1, e2):
        if b == 0:
            continue
        m, k = -a / b, c / b
        expr = f"{_num(m)}*x" if m else "0"
        if k:
            expr += f" {'+' if k > 0 else '-'} {_num(abs(k))}"
        # The board's legend prints "y = <label>", so the label is the right-hand side only.
        slope = "" if m == 0 else "x" if m == 1 else "-x" if m == -1 else f"{_num(m)}x"
        label = slope + (
            f" {'+' if k > 0 else '-'} {_num(abs(k))}" if k and slope else _num(k) if k else ""
        )
        functions.append({"expression": expr, "label": (label or "0")[:60]})
    cx, cy = (float(point[0]), float(point[1])) if point else (0.0, 0.0)
    spec: dict[str, Any] = {
        "type": "plot_function",
        "title": title,
        "functions": functions,
        "x_range": [round(cx - 7), round(cx + 7)],
        "y_range": [round(cy - 7), round(cy + 7)],
        "points": [],
    }
    if point:
        spec["points"] = [{"x": cx, "y": cy, "label": f"({_num(point[0])}, {_num(point[1])})"}]
    return spec


def _balance(left: str, right: str, title: str) -> dict:
    return {
        "type": "draw_geometry",
        "title": title,
        "points": [
            {"id": "F", "x": 5, "y": 3},
            {"id": "G", "x": 4, "y": 0},
            {"id": "H", "x": 6, "y": 0},
            {"id": "L", "x": 1, "y": 3},
            {"id": "R", "x": 9, "y": 3},
            {"id": "P", "x": 0, "y": 5, "label": left[:12]},
            {"id": "Q", "x": 2, "y": 5},
            {"id": "S", "x": 8, "y": 5, "label": right[:12]},
            {"id": "T", "x": 10, "y": 5},
        ],
        "segments": [
            {"from": "L", "to": "R"},
            {"from": "P", "to": "Q"},
            {"from": "S", "to": "T"},
            {"from": "L", "to": "P"},
            {"from": "R", "to": "T"},
        ],
        "polygons": [{"points": ["F", "G", "H"]}],
    }


def _math(latex: str, ref: str | None = None, label: str | None = None) -> dict:
    item: dict[str, Any] = {"type": "write_math", "latex": latex}
    if ref:
        item["ref"] = ref
    if label:
        item["label"] = label
    return item


def _note(text: str, ref: str | None = None) -> dict:
    item: dict[str, Any] = {"type": "write_text", "text": text}
    if ref:
        item["ref"] = ref
    return item


def _hl(target: str, note: str | None = None, color: str = "yellow") -> dict:
    return {"type": "highlight", "target_ref": target, "color": color, "note": note}


def _x(text: str, speech: str, board: list[dict] | None = None) -> Explanation:
    return Explanation(text=text, speech=speech, board=board or [])


# --- Units and explanations --------------------------------------------------------------------
UNITS = [
    Unit(U_MEANING, "What a solution means", None,
         "Recognise that a solution makes both equations true at the same time."),
    Unit(U_ADD, "Eliminate by adding", C_ELIM,
         "Add two equations when an unknown has opposite signs, so it cancels.",
         [SIGN_ERROR, INCONSISTENT_OP]),
    Unit(U_BACK, "Back-substitution", C_BACK,
         "Use the value you found to work out the other unknown.", [INCOMPLETE, SIGN_ERROR]),
    Unit(U_SUB, "Eliminate by subtracting", C_ELIM,
         "Subtract when an unknown has the same coefficient and sign, minding negatives.",
         [SIGN_ERROR, INCONSISTENT_OP]),
    Unit(U_SCALE, "Scaling an equation", C_SCALE,
         "Multiply every term on both sides so a pair of coefficients matches.",
         [PARTIAL_SCALING]),
    Unit(U_SOLVE, "Solve a pair from start to finish", C_ELIM,
         "Solve a pair of simultaneous equations fully and check the answer.",
         [SIGN_ERROR, INCONSISTENT_OP, PARTIAL_SCALING, INCOMPLETE]),
]  # fmt: skip

E1, E2 = (Fraction(1), Fraction(1), Fraction(10)), (Fraction(1), Fraction(-1), Fraction(4))
S1, S2 = (Fraction(2), Fraction(1), Fraction(7)), (Fraction(3), Fraction(2), Fraction(12))

EXPLANATIONS: dict[str, dict[str, Explanation]] = {
    U_MEANING: {
        "step_by_step": _x(
            "Simultaneous equations are two equations that share the same unknowns. A solution "
            "is one pair of values that makes both true at the same time. Try $x = 7$, $y = 3$ "
            "in $x + y = 10$ and $x - y = 4$: $7 + 3 = 10$ and $7 - 3 = 4$. Both work, so that "
            "pair is the solution. A pair that fits only one equation doesn't count.",
            "Simultaneous equations share the same unknowns. A solution is one pair of values "
            "that makes both equations true at the same time. Try x equals 7 and y equals 3. "
            "7 plus 3 is 10, and 7 minus 3 is 4. Both work, so that pair is the solution.",
            [
                _math(lin(*E1), "e1"),
                _math(lin(*E2), "e2"),
                _note("Try x = 7, y = 3"),
                _math("7 + 3 = 10 \\ \\checkmark", "c1"),
                _math("7 - 3 = 4 \\ \\checkmark", "c2"),
            ],
        ),
        "visual": _x(
            "Each equation is a straight line, and every point on a line fits that equation. "
            "The solution is the one point that sits on both lines: where they cross. For "
            "$x + y = 10$ and $x - y = 4$ the lines cross at $(7, 3)$, so $x = 7$ and $y = 3$.",
            "Each equation is a straight line. Every point on a line fits that equation. The "
            "solution is the one point on both lines, where they cross. Here they cross at "
            "7, 3, so x is 7 and y is 3.",
            [_plot(E1, E2, (Fraction(7), Fraction(3)), "The solution is where the lines cross")],
        ),
        "analogy": _x(
            "Think of two clues about two mystery numbers. Clue one: they add up to 10. Clue "
            "two: their difference is 4. Lots of pairs fit clue one, like 5 and 5, but only one "
            "pair fits both clues: 7 and 3. Solving simultaneous equations means finding the "
            "pair that satisfies every clue at once.",
            "Think of two clues about two mystery numbers. They add up to 10, and their "
            "difference is 4. Lots of pairs fit the first clue, but only 7 and 3 fit both.",
            [
                _note("Clue 1: x + y = 10", "k1"),
                _note("Clue 2: x - y = 4", "k2"),
                _math("x = 7,\\ y = 3", "s"),
                _hl("s", "fits both clues", "green"),
            ],
        ),
        "socratic": _x(
            "Quick puzzle: two numbers add to 10. Could they be 5 and 5? Sure. Now a second "
            "clue: their difference is 4. Do 5 and 5 still work? No, $5 - 5 = 0$. What about 7 "
            "and 3? $7 + 3 = 10$ and $7 - 3 = 4$. That pair passes both tests, and passing both "
            "is exactly what a solution means.",
            "Two numbers add to 10. Could they be 5 and 5? Now their difference must be 4. "
            "5 and 5 fails. 7 and 3 passes both tests, and that is what a solution means.",
            [
                _math(lin(*E1)),
                _math(lin(*E2)),
                _math("(5, 5):\\ 5 - 5 = 0 \\ne 4", "bad"),
                _hl("bad", "fails clue 2", "red"),
                _math("(7, 3)\\ \\checkmark", "good"),
            ],
        ),
        "exam_technique": _x(
            "'Solve simultaneously' means find the values that satisfy both equations. In the "
            "exam, finish by substituting into both original equations: it takes seconds and "
            "catches most slips. Checking $x = 7$, $y = 3$: $7 + 3 = 10$ and $7 - 3 = 4$. Both "
            "hold, so the answer is secure.",
            "Solve simultaneously means find values that satisfy both equations. Always finish "
            "by substituting into both original equations. It catches most slips.",
            [
                _math(lin(*E1)),
                _math(lin(*E2)),
                _note("Check in BOTH equations", "tip"),
                _hl("tip", "accuracy mark saver", "blue"),
            ],
        ),
    },
    U_ADD: {
        "step_by_step": _x(
            "When the same unknown has opposite signs, like $+y$ in one equation and $-y$ in the "
            "other, add the equations. Add the left sides together and the right sides "
            "together: $(x + y) + (x - y) = 10 + 4$. The $+y$ and $-y$ cancel, leaving "
            "$2x = 14$. One unknown gone.",
            "When the same unknown has opposite signs, like plus y and minus y, add the "
            "equations. Add the left sides and the right sides. The y terms cancel, leaving "
            "2 x equals 14.",
            [
                _math(lin(*E1), "e1"),
                _math(lin(*E2), "e2"),
                _hl("e2", "+y and -y cancel"),
                _math("2x = 14", "r", "Add"),
            ],
        ),
        "visual": _x(
            "Line the equations up so like terms sit in columns. Look down the $y$ column: $+y$ "
            "on top, $-y$ underneath. Added together they make zero. The $x$ column gives $2x$ "
            "and the number column gives $14$. So $2x = 14$.",
            "Line the equations up in columns. In the y column, plus y and minus y add to zero. "
            "The x column gives 2 x and the numbers give 14. So 2 x equals 14.",
            [
                _math("\\begin{aligned} x &+ y = 10 \\\\ x &- y = 4 \\end{aligned}", "cols"),
                _hl("cols", "y column adds to 0"),
                _math("2x + 0y = 14", "r"),
                _math("2x = 14", label="Result"),
            ],
        ),
        "analogy": _x(
            "Imagine $+y$ as walking forward $y$ steps and $-y$ as walking back $y$ steps. Do "
            "both and you're back where you started: they cancel. Adding the two equations does "
            "exactly that. The $y$ terms cancel, leaving $x + x = 10 + 4$, so $2x = 14$.",
            "Think of plus y as walking forward y steps and minus y as walking back y steps. Do "
            "both and they cancel. Adding the equations does exactly that, leaving 2 x equals 14.",
            [_note("+y then -y = back to start"), _math("x + x = 10 + 4", "r"), _math("2x = 14")],
        ),
        "socratic": _x(
            "Look at the $y$ terms: $+y$ and $-y$. What is $y + (-y)$? Zero. So if we add the "
            "whole equations, $y$ disappears. Left sides: $x + y + x - y = 2x$. Right sides: "
            "$10 + 4 = 14$. That gives $2x = 14$.",
            "What is y plus negative y? Zero. So adding the whole equations makes y disappear. "
            "The left sides give 2 x and the right sides give 14.",
            [_math("y + (-y) = 0", "z"), _hl("z", "the key idea", "green"), _math("2x = 14")],
        ),
        "exam_technique": _x(
            "Examiners give a method mark for correctly eliminating one unknown. Signs decide "
            "the operation: opposite signs, like $+y$ and $-y$, mean add. Write the addition "
            "out, $2x = 14$, so the marker sees your method even if a later step slips.",
            "There's a method mark for eliminating one unknown correctly. Opposite signs mean "
            "add. Write the addition line out so the examiner can see your method.",
            [
                _note("Opposite signs -> ADD", "rule"),
                _hl("rule", "method mark", "blue"),
                _math("2x = 14", label="M1"),
            ],
        ),
    },
    U_BACK: {
        "step_by_step": _x(
            "Once you know one unknown, put its value into either original equation. From "
            "$2x = 14$ we get $x = 7$. Substitute into $x + y = 10$: $7 + y = 10$, so $y = 3$. "
            "Don't stop after $x$: the answer needs both values.",
            "Once you know one unknown, put its value into an original equation. x is 7, so "
            "7 plus y equals 10, and y is 3. The answer needs both values.",
            [_math("x = 7", "x"), _math("7 + y = 10", "s", "Substitute"), _math("y = 3")],
        ),
        "visual": _x(
            "Picture the first equation with a gap where $x$ was: $\\square + y = 10$. Drop "
            "the 7 into the gap: $7 + y = 10$. Now only $y$ is unknown, and $y = 3$.",
            "Picture the first equation with a gap where x was. Drop 7 into the gap. Now only "
            "y is unknown, and y equals 3.",
            [
                _math("\\square + y = 10", "gap"),
                _hl("gap", "x goes here"),
                _math("7 + y = 10"),
                _math("y = 3"),
            ],
        ),
        "analogy": _x(
            "It's a two-number lock. Elimination cracked the first number, $x = 7$. Use it as "
            "the key for the second: put 7 into $x + y = 10$ to get $7 + y = 10$, so $y = 3$. "
            "The lock only opens with both numbers.",
            "It's a two-number lock. Elimination cracked x equals 7. Use it to find y: 7 plus y "
            "equals 10, so y is 3. The lock only opens with both.",
            [_note("Lock code: (x, y)"), _math("x = 7"), _math("7 + y = 10"), _math("y = 3")],
        ),
        "socratic": _x(
            "We know $x = 7$. If $x + y = 10$ and $x$ is 7, what must $y$ be to make 10? It has "
            "to be 3. That's back-substitution: use the value you know to unlock the other.",
            "We know x is 7. If x plus y is 10, what must y be? It has to be 3. That's "
            "back substitution.",
            [_math("7 + y = 10", "q"), _hl("q", "what makes 10?"), _math("y = 3")],
        ),
        "exam_technique": _x(
            "Many students lose the final accuracy mark by stopping at $x = 7$. Substitute back "
            "to get $y$, then state both clearly: $x = 7$, $y = 3$. Choose the simpler equation "
            "to substitute into: fewer chances to slip.",
            "Students often lose the last mark by stopping at x. Substitute back, find y, and "
            "state both values clearly. Use the simpler equation.",
            [
                _math("7 + y = 10", label="Sub into simpler eqn"),
                _math("x = 7,\\ y = 3", "ans"),
                _hl("ans", "state BOTH", "blue"),
            ],
        ),
    },
    U_SUB: {
        "step_by_step": _x(
            "When an unknown has the same coefficient and the same sign in both equations, "
            "subtract. With $3x + 2y = 16$ and $x + 2y = 8$, subtract every term: $3x - x = 2x$, "
            "$2y - 2y = 0$, $16 - 8 = 8$. So $2x = 8$. Careful with negatives: "
            "$-y - (-y) = 0$, because subtracting a negative means adding.",
            "When an unknown has the same coefficient and sign, subtract. 3 x minus x is 2 x, "
            "2 y minus 2 y is zero, 16 minus 8 is 8. So 2 x equals 8. Careful: subtracting a "
            "negative means adding.",
            [
                _math("3x + 2y = 16", "e1"),
                _math("x + 2y = 8", "e2"),
                _hl("e2", "same +2y: subtract"),
                _math("2x = 8", label="Subtract"),
                _math("-y - (-y) = 0", "neg"),
                _hl("neg", "minus a negative = plus", "red"),
            ],
        ),
        "visual": _x(
            "Stack the equations and subtract column by column, like a written subtraction sum. "
            "$x$ column: $3x - x = 2x$. $y$ column: $2y - 2y = 0$, gone. Numbers: $16 - 8 = 8$. "
            "Result: $2x = 8$.",
            "Stack the equations and subtract column by column. 3 x minus x is 2 x. 2 y minus "
            "2 y is zero. 16 minus 8 is 8. So 2 x equals 8.",
            [
                _math("\\begin{aligned} 3x &+ 2y = 16 \\\\ -(x &+ 2y = 8) \\end{aligned}", "cols"),
                _hl("cols", "subtract each column"),
                _math("2x = 8"),
            ],
        ),
        "analogy": _x(
            "Two shopping baskets. Basket A: 3 apples and 2 bananas cost 16. Basket B: 1 apple "
            "and 2 bananas cost 8. The bananas are identical, so the price difference comes only "
            "from the 2 extra apples: $2x = 8$. Subtracting the equations compares the baskets.",
            "Basket A has 3 apples and 2 bananas for 16. Basket B has 1 apple and 2 bananas for "
            "8. The bananas match, so the difference is 2 apples costing 8.",
            [
                _note("A: 3 apples + 2 bananas = 16"),
                _note("B: 1 apple + 2 bananas = 8"),
                _math("2x = 8", "d"),
                _hl("d", "difference = 2 apples", "green"),
            ],
        ),
        "socratic": _x(
            "Both equations have $+2y$. If we add them, do the $y$ terms cancel? No, we'd get "
            "$4y$. What if we subtract? $2y - 2y = 0$. So subtract everything: $3x - x$ and "
            "$16 - 8$. That leaves $2x = 8$.",
            "Both have plus 2 y. Adding gives 4 y, which doesn't cancel. Subtracting gives zero. "
            "So subtract everything, leaving 2 x equals 8.",
            [
                _math("2y + 2y = 4y", "no"),
                _hl("no", "doesn't cancel", "red"),
                _math("2y - 2y = 0", "yes"),
                _hl("yes", "cancels", "green"),
            ],
        ),
        "exam_technique": _x(
            "Rule examiners love to test: same signs, subtract; different signs, add. Write the "
            "subtraction with brackets, $(3x + 2y) - (x + 2y) = 16 - 8$, so every sign is "
            "visible. That one line earns the method mark and prevents sign errors.",
            "Same signs, subtract. Different signs, add. Write the subtraction with brackets so "
            "every sign is visible. That line earns the method mark.",
            [
                _math("(3x + 2y) - (x + 2y) = 16 - 8", "b"),
                _hl("b", "brackets show signs", "blue"),
                _math("2x = 8", label="M1"),
            ],
        ),
    },
    U_SCALE: {
        "step_by_step": _x(
            "If no coefficients match, make them match. In $2x + y = 7$ and $3x + 2y = 12$, "
            "multiply the whole first equation by 2: $4x + 2y = 14$. Every term is multiplied, "
            "on both sides, including the number. Now both have $2y$, so you can subtract.",
            "If no coefficients match, make them match. Multiply the whole first equation by 2 "
            "to get 4 x plus 2 y equals 14. Every term gets multiplied, including the number.",
            [
                _math(lin(*S1), "e1"),
                _math(lin(*S2), "e2"),
                _math("2 \\times (2x + y) = 2 \\times 7", "m"),
                _math("4x + 2y = 14", "r"),
                _hl("r", "now 2y matches", "green"),
            ],
        ),
        "visual": _x(
            "Picture the multiplier wrapping the entire equation: $2 \\times (2x + y) = "
            "2 \\times 7$. Everything inside the bracket and on the right is doubled: "
            "$4x + 2y = 14$. If any term is left out, the equation is no longer true.",
            "Picture the multiplier wrapping the entire equation. Everything inside and on the "
            "right is doubled, giving 4 x plus 2 y equals 14.",
            [
                _math("2 \\times (2x + y) = 2 \\times 7", "m"),
                _hl("m", "multiply EVERY term"),
                _math("4x + 2y = 14"),
            ],
        ),
        "analogy": _x(
            "An equation is a balanced scale. Doubling only one side would tip it over. Double "
            "everything on both sides and it stays balanced: $2x + y = 7$ becomes "
            "$4x + 2y = 14$.",
            "An equation is a balanced scale. Double only one side and it tips. Double "
            "everything and it stays balanced.",
            [_balance("4x + 2y", "14", "Double both pans: still balanced"), _math("4x + 2y = 14")],
        ),
        "socratic": _x(
            "We want the $y$ terms to match. The first equation has $y$, the second $2y$. What "
            "could we multiply the first equation by to get $2y$? By 2. And if we double the "
            "left side, what must happen to the 7 to keep it true? It doubles too: "
            "$4x + 2y = 14$.",
            "The first equation has y, the second 2 y. Multiply the first by 2. If the left "
            "side doubles, the 7 must double too.",
            [
                _math("y \\times 2 = 2y", "q"),
                _hl("q", "match the y terms"),
                _math("7 \\times 2 = 14"),
            ],
        ),
        "exam_technique": _x(
            "Choose the multiplier that makes one pair of coefficients equal, and write it next "
            "to the equation, like $\\times 2$. The most common lost mark is forgetting to "
            "multiply the number on the right. Check every term changed: $4x + 2y = 14$.",
            "Choose the multiplier and write it beside the equation. The most common lost mark "
            "is forgetting to multiply the number on the right.",
            [
                _math("2x + y = 7 \\quad (\\times 2)", "m"),
                _math("4x + 2y = 14", "r"),
                _hl("r", "did the 7 change?", "blue"),
            ],
        ),
    },
    U_SOLVE: {
        "step_by_step": _x(
            "Put it together: 1. Make one unknown's coefficients match, multiplying if needed. "
            "2. Add or subtract to eliminate it. 3. Solve for the other unknown. 4. Substitute "
            "back. 5. Check in both equations. For $x + y = 10$, $x - y = 4$: add to get "
            "$2x = 14$, so $x = 7$, then $y = 3$.",
            "Put it together. Match coefficients, add or subtract to eliminate, solve, "
            "substitute back, and check in both equations.",
            [
                _note("1 match  2 eliminate  3 solve  4 substitute  5 check"),
                _math("2x = 14", label="Add"),
                _math("x = 7"),
                _math("y = 3", label="Sub"),
            ],
        ),
        "visual": _x(
            "Every pair you solve is two lines crossing at one point. Elimination finds that "
            "point's coordinates algebraically. For $x + y = 10$ and $x - y = 4$, the algebra "
            "gives $x = 7$, $y = 3$, exactly where the lines cross on the graph.",
            "Every pair is two lines crossing at one point. Elimination finds that point "
            "algebraically.",
            [_plot(E1, E2, (Fraction(7), Fraction(3)), "Algebra and graph agree")],
        ),
        "analogy": _x(
            "Solving a pair is detective work: eliminate one suspect (an unknown), identify the "
            "other (solve), use that to reveal the first (substitute back), then check both "
            "alibis (both equations).",
            "Solving is detective work. Eliminate one unknown, solve the other, substitute back, "
            "and check both alibis.",
            [_note("Eliminate -> Solve -> Substitute -> Check")],
        ),
        "socratic": _x(
            "Given a new pair, what's your first question? Do any coefficients match? If yes: "
            "same sign, subtract; opposite signs, add. If not, what do you multiply by? Then "
            "solve, substitute back, and check both equations.",
            "First question: do any coefficients match? Same sign subtract, opposite add, "
            "otherwise multiply first. Then solve, substitute back and check.",
            [_note("Match? Same sign -> subtract, opposite -> add, none -> multiply")],
        ),
        "exam_technique": _x(
            "Full method in an exam: show any multiplied equations, the elimination line, the "
            "first value, the substitution line, and both answers stated clearly. Marks usually "
            "split into a method mark and an accuracy mark for each value.",
            "In the exam show every line: multiplied equations, elimination, first value, "
            "substitution, and both answers.",
            [_note("M1 eliminate, A1 first value, A1 second value")],
        ),
    },
}

NOTES = {
    U_MEANING: "A solution is a pair (x, y) that makes BOTH equations true; graphically, where "
    "the two lines cross. A pair that fits only one equation is not a solution.",
    U_ADD: "If an unknown has opposite signs in the two equations (e.g. +y and -y), add the "
    "equations: left side + left side = right side + right side. That unknown cancels.",
    U_BACK: "After finding one unknown, substitute it into an original equation and solve for "
    "the other. Always give both values.",
    U_SUB: "If an unknown has the same coefficient and sign in both equations, subtract: every "
    "term of the second is subtracted. Subtracting a negative term means adding it.",
    U_SCALE: "Multiply EVERY term on BOTH sides of an equation by the same number so one pair "
    "of coefficients matches; forgetting the right-hand side is the classic mistake.",
    U_SOLVE: "Full method: match coefficients (scale if needed), add/subtract to eliminate, "
    "solve, substitute back, check in both equations.",
}


# --- Question generation -----------------------------------------------------------------------
def _solution(rng: Random, difficulty: str) -> tuple[int, int]:
    lo, hi = {"easy": (1, 6), "medium": (-4, 8), "hard": (-6, 9)}[difficulty]
    while True:
        x0, y0 = rng.randint(lo, hi), rng.randint(lo, hi)
        if x0 and y0 and x0 != y0 and x0 != -y0:
            return x0, y0


def _pick(rng: Random, values: list[int]) -> int:
    return values[rng.randrange(len(values))]


def _system_add(rng: Random, difficulty: str) -> tuple[Coeffs, Coeffs, tuple[int, int]]:
    x0, y0 = _solution(rng, difficulty)
    if difficulty == "easy":
        a1, a2, b = 1, 1, 1
    elif difficulty == "medium":
        a1, a2, b = rng.randint(1, 4), rng.randint(1, 3), rng.randint(1, 3)
    else:
        a1, a2, b = rng.randint(2, 5), _pick(rng, [-1, 1, 2, 3]), rng.randint(2, 4)
        if a1 + a2 == 0:
            a2 += 2
    return _eq(a1, b, x0, y0), _eq(a2, -b, x0, y0), (x0, y0)


def _system_sub(rng: Random, difficulty: str) -> tuple[Coeffs, Coeffs, tuple[int, int]]:
    x0, y0 = _solution(rng, difficulty)
    if difficulty == "easy":
        a1, a2, b = rng.randint(2, 4), 1, rng.randint(1, 3)
    elif difficulty == "medium":
        a1, a2, b = rng.randint(2, 5), 1, -rng.randint(1, 3)
    else:
        a1, a2, b = rng.randint(2, 5), _pick(rng, [-2, -1, 1]), -rng.randint(2, 4)
    if a1 == a2:
        a1 += 1
    return _eq(a1, b, x0, y0), _eq(a2, b, x0, y0), (x0, y0)


def _system_scale(rng: Random, difficulty: str) -> tuple[Coeffs, Coeffs, tuple[int, int]]:
    x0, y0 = _solution(rng, difficulty)
    k = 2 if difficulty != "hard" else rng.randint(2, 3)
    b1 = 1 if difficulty == "easy" else _pick(rng, [-1, 1])
    a1 = rng.randint(1, 4)
    a2 = rng.randint(1, 5)
    if a2 == k * a1:
        a2 += 1
    return _eq(a1, b1, x0, y0), _eq(a2, k * b1, x0, y0), (x0, y0)


def _say_pair(e1: Coeffs, e2: Coeffs) -> str:
    return f"{lin_speech(*e1)}, and {lin_speech(*e2)}"


def _combine_question(unit_id: str, rng: Random, difficulty: str, operation: str) -> QuestionSpec:
    e1, e2, _ = (_system_add if operation == "add" else _system_sub)(rng, difficulty)
    sign = 1 if operation == "add" else -1
    expected = (e1[0] + sign * e2[0], Fraction(0), e1[2] + sign * e2[2])
    verb, verb_ing = ("Add", "Adding") if operation == "add" else ("Subtract", "Subtracting")
    what = "the equations" if operation == "add" else "the second equation from the first"
    prompt = (
        f"{verb} {what} to eliminate $y$:\n${lin(*e1)}$\n${lin(*e2)}$\nWhat equation do you get?"
    )
    speech = f"{verb} {what} to eliminate y. The equations are {_say_pair(e1, e2)}. "
    speech += "What equation do you get?"
    b1 = e1[1]
    hints = [
        _x(
            f"Look at the $y$ terms: ${_term(b1, 'y', True)}$ and ${_term(e2[1], 'y', True)}$. "
            + (
                "Opposite signs cancel when you add."
                if operation == "add"
                else "They're identical, so subtracting makes them zero."
            ),
            "Look at the y terms. "
            + (
                "Opposite signs cancel when you add."
                if operation == "add"
                else "They match, so subtracting makes them zero."
            ),
        ),
        _x(
            f"Work column by column: the $x$ terms ${_term(e1[0], 'x', True)}$ and "
            f"${_term(e2[0], 'x', True)}$, then the numbers ${_latex_num(e1[2])}$ and "
            f"${_latex_num(e2[2])}$. "
            + ("" if operation == "add" else "Subtracting a negative means adding."),
            "Work column by column: the x terms, then the numbers on the right. "
            + ("" if operation == "add" else "Subtracting a negative means adding."),
            [_math(lin(*e1), "h1"), _math(lin(*e2), "h2")],
        ),
        _x(
            f"The $y$ terms cancel and the $x$ terms give ${_term(expected[0], 'x', True)}$. "
            f"Now work out the right-hand side: ${_latex_num(e1[2])} "
            f"{'+' if operation == 'add' else '-'} ({_latex_num(e2[2])})$.",
            f"The y terms cancel and the x terms give {_say_num(expected[0])} x. Now work out "
            "the right-hand side.",
        ),
    ]
    worked = _x(
        f"{verb_ing}: the $y$ terms cancel, giving ${lin(*expected)}$.",
        f"{verb_ing}, the y terms cancel, giving {lin_speech(*expected)}.",
        [
            _math(lin(*e1), "w1"),
            _math(lin(*e2), "w2"),
            _math(lin(*expected), "w3", verb),
            _hl("w3", "y eliminated", "green"),
        ],
    )
    return QuestionSpec(
        unit_id=unit_id,
        kind=f"combine_{operation}",
        prompt=prompt,
        prompt_speech=speech,
        answer_format="equation",
        variables=XY,
        difficulty=difficulty,
        key={"e1": _ser(e1), "e2": _ser(e2), "op": operation, "expected": _ser(expected)},
        hints=hints,
        worked=worked,
        board=[_math(lin(*e1), "q1", "(1)"), _math(lin(*e2), "q2", "(2)")],
        answer_example="?x = ?",
        interaction={"kind": "equation", "allow_working": True},
        forbidden=[lin(*expected), _num(expected[2])],
    )


def _scaling_question(rng: Random, difficulty: str) -> QuestionSpec:
    x0, y0 = _solution(rng, difficulty)
    a = rng.randint(1, 4)
    b = rng.randint(1, 4) if difficulty == "easy" else _pick(rng, [-3, -2, -1, 1, 2, 3])
    k = {"easy": 2, "medium": 3}.get(difficulty) or rng.randint(3, 5)
    e = _eq(a, b, x0, y0)
    expected = (k * e[0], k * e[1], k * e[2])
    prompt = f"Multiply every term of ${lin(*e)}$ by ${k}$. Write the new equation."
    speech = f"Multiply every term of {lin_speech(*e)} by {k}. Write the new equation."
    hints = [
        _x(
            "Multiplying an equation means multiplying every term on both sides, including "
            "the number on the right.",
            "Multiply every term on both sides, including the number on the right.",
        ),
        _x(
            f"Do each term separately: ${k} \\times {_term(a, 'x', True)}$, "
            f"${k} \\times ({_term(b, 'y', True)})$ and ${k} \\times {_latex_num(e[2])}$.",
            f"Do each term separately: {k} times each term on the left, and {k} times the "
            "number on the right.",
        ),
        _x(
            f"The left side becomes ${lin(expected[0], expected[1], 0).split(' =')[0]}$. "
            f"Now multiply the right-hand side by ${k}$.",
            f"The left side becomes {lin_speech(expected[0], expected[1], 0).split(' equals')[0]}"
            f". Now multiply the right-hand side by {k}.",
        ),
    ]
    worked = _x(
        f"Multiply all three terms by ${k}$: ${lin(*expected)}$.",
        f"Multiply all three terms by {k}: {lin_speech(*expected)}.",
        [
            _math(f"{k} \\times ({lin(*e).split(' =')[0]}) = {k} \\times {_latex_num(e[2])}"),
            _math(lin(*expected), "w", f"\\times {k}"),
            _hl("w", "every term scaled", "green"),
        ],
    )
    return QuestionSpec(
        unit_id=U_SCALE,
        kind="scale",
        prompt=prompt,
        prompt_speech=speech,
        answer_format="equation",
        variables=XY,
        difficulty=difficulty,
        key={"e": _ser(e), "k": k, "expected": _ser(expected)},
        hints=hints,
        worked=worked,
        board=[_math(f"{lin(*e)} \\quad (\\times {k})", "q1")],
        answer_example="?x + ?y = ?",
        interaction={"kind": "equation"},
        forbidden=[lin(*expected)],
    )


def _back_question(rng: Random, difficulty: str) -> QuestionSpec:
    x0, y0 = _solution(rng, difficulty)
    if difficulty == "easy":
        a, b = 1, 1
    elif difficulty == "medium":
        a, b = rng.randint(1, 4), rng.randint(1, 3)
    else:
        a, b = rng.randint(2, 5), -rng.randint(2, 4)
    e = _eq(a, b, x0, y0)
    rest = e[2] - a * x0
    prompt = f"You found $x = {x0}$. Substitute it into ${lin(*e)}$. What is $y$?"
    speech = f"You found x equals {_say_num(x0)}. Substitute it into {lin_speech(*e)}. What is y?"
    sub = f"{_latex_num(a) if a != 1 else ''}({x0})" if a != 1 else f"({x0})"
    hints = [
        _x(
            f"Replace $x$ with ${x0}$ in ${lin(*e)}$.",
            f"Replace x with {_say_num(x0)} in the equation.",
        ),
        _x(
            f"That gives ${sub} {_term(b, 'y', False).strip()} = {_latex_num(e[2])}$. Work out "
            f"${a} \\times {x0}$ first.",
            f"Work out {a} times {_say_num(x0)} first, then rearrange for y.",
        ),
        _x(
            f"Move the number across: ${_term(b, 'y', True)} = {_latex_num(e[2])} - "
            f"({_latex_num(a * x0)}) = {_latex_num(rest)}$. Now divide by ${_latex_num(b)}$.",
            f"Move the number across to get {_say_num(b)} y equals {_say_num(rest)}. Now divide "
            f"by {_say_num(b)}.",
        ),
    ]
    worked = _x(
        f"${sub} {_term(b, 'y', False).strip()} = {_latex_num(e[2])}$, so "
        f"${_term(b, 'y', True)} = {_latex_num(rest)}$ and $y = {y0}$.",
        f"So {_say_num(b)} y equals {_say_num(rest)}, and y equals {_say_num(y0)}.",
        [
            _math(f"{sub} {_term(b, 'y', False).strip()} = {_latex_num(e[2])}"),
            _math(f"{_term(b, 'y', True)} = {_latex_num(rest)}"),
            _math(f"y = {y0}", "w"),
            _hl("w", "second unknown found", "green"),
        ],
    )
    return QuestionSpec(
        unit_id=U_BACK,
        kind="back_substitute",
        prompt=prompt,
        prompt_speech=speech,
        answer_format="number",
        variables=["y"],
        difficulty=difficulty,
        key={"e": _ser(e), "x": x0, "y": y0},
        hints=hints,
        worked=worked,
        board=[_math(f"x = {x0}", "q1"), _math(lin(*e), "q2")],
        answer_example="y = ?",
        interaction={"kind": "number", "allow_working": True},
        forbidden=[f"y = {y0}"],
    )


def _meaning_question(rng: Random, difficulty: str) -> QuestionSpec:
    x0, y0 = _solution(rng, "easy" if difficulty == "easy" else "medium")
    a2, b2 = _pick(rng, [2, 3]), _pick(rng, [-1, -2, 1])  # a2 != b2: never a copy of eq 1
    e1, e2 = _eq(1, 1, x0, y0), _eq(a2, b2, x0, y0)
    is_solution = rng.random() < 0.5
    if is_solution:
        px, py = Fraction(x0), Fraction(y0)
    else:
        shift = _pick(rng, [-2, -1, 1, 2])
        px, py = Fraction(x0 + shift), Fraction(y0 - shift)  # still fits x + y = c1
    v2 = a2 * px + b2 * py
    pair = f"$x = {_num(px)}$, $y = {_num(py)}$"
    prompt = f"Is {pair} a solution of ${lin(*e1)}$ and ${lin(*e2)}$? Answer yes or no."
    speech = (
        f"Is x equals {_say_num(px)}, y equals {_say_num(py)} a solution of "
        f"{_say_pair(e1, e2)}? Answer yes or no."
    )
    check2 = f"{_latex_num(a2) if a2 != 1 else ''}({_num(px)}) {'+' if b2 > 0 else '-'} " + (
        f"{_latex_num(abs(b2)) if abs(b2) != 1 else ''}({_num(py)})"
    )
    hints = [
        _x(
            "A solution has to make both equations true, not just one.",
            "A solution has to make both equations true, not just one.",
        ),
        _x(
            f"Substitute into the second equation: ${check2}$. What does it come to?",
            "Substitute the values into the second equation. What does it come to?",
        ),
        _x(
            f"${check2} = {_latex_num(v2)}$, and the equation needs ${_latex_num(e2[2])}$. "
            "Compare them.",
            f"The second equation gives {_say_num(v2)}, and it needs {_say_num(e2[2])}. "
            "Compare them.",
        ),
    ]
    verdict = "yes" if is_solution else "no"
    worked = _x(
        f"First: ${_num(px)} + {_num(py)} = {_latex_num(e1[2])}$. Second: ${check2} = "
        f"{_latex_num(v2)}$. "
        + (
            "Both are true, so yes." if is_solution else f"That isn't ${_latex_num(e2[2])}$, so no."
        ),
        "Both equations are true, so yes."
        if is_solution
        else "It fits the first equation but not the second, so no.",
        [
            _math(f"{_num(px)} + {_num(py)} = {_latex_num(e1[2])}\\ \\checkmark"),
            _math(
                f"{check2} = {_latex_num(v2)}"
                + ("\\ \\checkmark" if is_solution else f" \\ne {_latex_num(e2[2])}"),
                "w",
            ),
            _hl("w", "check both", "green" if is_solution else "red"),
        ],
    )
    return QuestionSpec(
        unit_id=U_MEANING,
        kind="is_solution",
        prompt=prompt,
        prompt_speech=speech,
        answer_format="choice",
        variables=XY,
        difficulty=difficulty,
        key={
            "e1": _ser(e1),
            "e2": _ser(e2),
            "pair": [_num(px), _num(py)],
            "answer": verdict,
            "second_value": _num(v2),
        },
        hints=hints,
        worked=worked,
        board=[
            _math(lin(*e1), "q1"),
            _math(lin(*e2), "q2"),
            _math(f"x = {_num(px)},\\ y = {_num(py)}", "q3"),
        ],
        choices=["yes", "no"],
        interaction={"kind": "true_false"},
        forbidden=[],
    )


def _graph_question(rng: Random, difficulty: str) -> QuestionSpec:
    """Find the solution on a graph by clicking it. The crossing point is not marked."""
    lo, hi = (1, 5) if difficulty == "easy" else (-4, 4)
    while True:
        x0, y0 = rng.randint(lo, hi), rng.randint(lo, hi)
        if x0 and y0 and x0 != y0:
            break
    b2 = _pick(rng, [-1, -1, 1])
    e1, e2 = _eq(1, 1, x0, y0), _eq(2, b2, x0, y0)
    plot = _plot(e1, e2, None, "Two equations, two lines")
    plot["x_range"], plot["y_range"] = [-7, 7], [-7, 7]
    prompt = (
        f"The lines are ${lin(*e1)}$ and ${lin(*e2)}$. Click the point that solves both equations."
    )
    speech = f"The lines are {_say_pair(e1, e2)}. Click the point that solves both equations."
    hints = [
        _x(
            "Every point on a line fits that line's equation. Where is a point on both lines?",
            "Every point on a line fits that line's equation. Where is a point on both lines?",
        ),
        _x(
            "Follow the two lines until they meet, then read across to the $x$ axis.",
            "Follow the two lines until they meet, then read across to the x axis.",
        ),
        _x(
            "Click exactly where the two lines cross, then check the pair in both equations.",
            "Click exactly where the two lines cross, then check the pair in both equations.",
        ),
    ]
    worked = _x(
        f"The lines cross at $({x0}, {y0})$, so $x = {x0}$ and $y = {y0}$ make both equations "
        "true.",
        f"The lines cross at {_say_num(x0)}, {_say_num(y0)}, so x equals {_say_num(x0)} and y "
        f"equals {_say_num(y0)} make both equations true.",
        [_plot(e1, e2, (Fraction(x0), Fraction(y0)), "The solution is where the lines cross")],
    )
    return QuestionSpec(
        unit_id=U_MEANING,
        kind="graph_solution",
        prompt=prompt,
        prompt_speech=speech,
        answer_format="values",
        variables=XY,
        difficulty=difficulty,
        key={"e1": _ser(e1), "e2": _ser(e2), "x": x0, "y": y0},
        hints=hints,
        worked=worked,
        board=[],
        answer_example="x = ?, y = ?",
        forbidden=[f"x = {x0}", f"y = {y0}", f"({x0}, {y0})"],
        interaction={"kind": "graph_point", "visual": {**plot, "action_id": "wb_000"}},
    )


def _solve_question(rng: Random, difficulty: str, focus: str | None) -> QuestionSpec:
    if focus == PARTIAL_SCALING or difficulty == "hard":
        e1, e2, sol = _system_scale(rng, "medium" if difficulty == "easy" else difficulty)
    elif focus == SIGN_ERROR or difficulty == "medium":
        e1, e2, sol = _system_sub(rng, "medium")
    else:
        e1, e2, sol = (_system_add if rng.random() < 0.5 else _system_sub)(rng, "easy")
    x0, y0 = sol
    prompt = f"Solve the simultaneous equations:\n${lin(*e1)}$\n${lin(*e2)}$"
    speech = f"Solve the simultaneous equations {_say_pair(e1, e2)}."
    plan = _plan_text(e1, e2)
    (a1, b1, c1), (a2, b2, c2) = e1, e2
    ax, cx = a1 * b2 - a2 * b1, c1 * b2 - c2 * b1
    hints = [
        _x(
            "Start by asking: do the $y$ coefficients match? Same sign, subtract; opposite "
            "signs, add; otherwise multiply one equation first.",
            "Do the y coefficients match? Same sign subtract, opposite add, otherwise multiply "
            "one equation first.",
        ),
        _x(plan[0], plan[1], [_math(lin(*e1), "h1"), _math(lin(*e2), "h2")]),
        _x(
            f"Eliminating $y$ gives ${lin(ax, 0, cx)}$. Solve for $x$, then substitute back "
            "for $y$.",
            f"Eliminating y gives {lin_speech(ax, 0, cx)}. Solve for x, then substitute back "
            "for y.",
        ),
    ]
    worked = _x(
        f"{plan[0]} That gives ${lin(ax, 0, cx)}$, so $x = {x0}$. Substituting back gives "
        f"$y = {y0}$.",
        f"{plan[1]} That gives x equals {_say_num(x0)}, and substituting back gives y equals "
        f"{_say_num(y0)}.",
        [
            _math(lin(ax, 0, cx), label="Eliminate y"),
            _math(f"x = {x0}"),
            _math(f"y = {y0}", "w"),
            _hl("w", "both values", "green"),
            _plot(e1, e2, (Fraction(x0), Fraction(y0)), "Check: the lines cross here"),
        ],
    )
    return QuestionSpec(
        unit_id=U_SOLVE,
        kind="solve",
        prompt=prompt,
        prompt_speech=speech,
        answer_format="values",
        variables=XY,
        difficulty=difficulty,
        key={"e1": _ser(e1), "e2": _ser(e2), "x": x0, "y": y0},
        hints=hints,
        worked=worked,
        board=[_math(lin(*e1), "q1", "(1)"), _math(lin(*e2), "q2", "(2)")],
        answer_example="x = ?, y = ?",
        interaction={"kind": "values", "allow_working": True},
        forbidden=[f"x = {x0}", f"y = {y0}"],
    )


def _plan_text(e1: Coeffs, e2: Coeffs) -> tuple[str, str]:
    b1, b2 = e1[1], e2[1]
    if b1 == b2:
        return (
            "The $y$ terms match with the same sign, so subtract equation (2) from (1).",
            "The y terms match with the same sign, so subtract the second from the first.",
        )
    if b1 == -b2:
        return (
            "The $y$ terms have opposite signs, so add the equations.",
            "The y terms have opposite signs, so add the equations.",
        )
    k = b2 / b1
    return (
        f"Multiply equation (1) by ${_latex_num(k)}$ so the $y$ terms match, then subtract.",
        f"Multiply the first equation by {_say_num(k)} so the y terms match, then subtract.",
    )


def _ser(c: Coeffs) -> list[str]:
    return [_num(v) for v in c]


def _de(c: list[str]) -> Coeffs:
    return Fraction(c[0]), Fraction(c[1]), Fraction(c[2])


# --- Misconception simulation ------------------------------------------------------------------
def _sign_flips(e: Coeffs) -> list[Coeffs]:
    """Each negative term of `e` treated as positive (the seeded sign-error description)."""
    out = []
    for i, v in enumerate(e):
        if v < 0:
            flipped = list(e)
            flipped[i] = -v
            out.append(tuple(flipped))
    return out  # type: ignore[return-value]


def _combine(e1: Coeffs, e2: Coeffs, lhs_sign: int, rhs_sign: int) -> Coeffs:
    return e1[0] + lhs_sign * e2[0], e1[1] + lhs_sign * e2[1], e1[2] + rhs_sign * e2[2]


def _diagnose_combine(student: Coeffs, key: dict[str, Any]) -> tuple[str | None, str | None]:
    e1, e2 = _de(key["e1"]), _de(key["e2"])
    s = 1 if key["op"] == "add" else -1
    prop = answers.proportional
    flipped = [(e1, f) for f in _sign_flips(e2)] + [(f, e2) for f in _sign_flips(e1)]
    for f1, f2 in flipped:
        if prop(student, _combine(f1, f2, s, s)):
            return "sign_error", SIGN_ERROR
    if prop(student, _combine(e1, e2, s, -s)):
        return "inconsistent_operation", INCONSISTENT_OP
    if prop(student, _combine(e1, e2, -s, -s)):
        return "wrong_operation", None
    if s == -1:  # subtracting, but one term of (2) added instead of subtracted
        for i in range(2):
            wrong = list(_combine(e1, e2, -1, -1))
            wrong[i] = e1[i] + e2[i]
            if prop(student, tuple(wrong)):
                return "sign_error", SIGN_ERROR
    return None, None


def _solve_variants(e1: Coeffs, e2: Coeffs) -> list[tuple[str, str | None, Coeffs, Coeffs]]:
    """Systems a student effectively solved when making each seeded mistake."""
    variants: list[tuple[str, str | None, Coeffs, Coeffs]] = []
    for f in _sign_flips(e1):
        variants.append(("sign_error", SIGN_ERROR, f, e2))
    for f in _sign_flips(e2):
        variants.append(("sign_error", SIGN_ERROR, e1, f))
    # Scaling only some terms of the equation that had to be multiplied.
    b1, b2 = e1[1], e2[1]
    if b1 and b2 and abs(b1) != abs(b2):
        k = b2 / b1
        full = (k * e1[0], k * e1[1], k * e1[2])
        for keep in ((0,), (2,), (0, 2)):
            partial = tuple(e1[i] if i in keep else full[i] for i in range(3))
            variants.append(("partial_scaling", PARTIAL_SCALING, partial, e2))  # type: ignore
    return variants


def _inconsistent_x(e1: Coeffs, e2: Coeffs) -> Fraction | None:
    (a1, b1, c1), (a2, b2, c2) = e1, e2
    det = a1 * b2 - a2 * b1
    return (c1 * b2 + c2 * b1) / det if det else None


# --- Pack --------------------------------------------------------------------------------------
class SimultaneousEquationsPack:
    topic_id = TOPIC_ID

    def units(self) -> list[Unit]:
        return list(UNITS)

    def explain(self, unit_id: str, style: str) -> Explanation:
        styles = EXPLANATIONS[unit_id]
        return styles.get(style) or styles["step_by_step"]

    def teaching_notes(self, unit_id: str) -> str:
        return NOTES[unit_id]

    def intro(self) -> Explanation:
        """Welcome hook: a two-clue shopping puzzle that one equation alone can't solve."""
        return _x(
            "Here's a puzzle. A pen and a notebook cost 10 dollars together, and the notebook "
            "costs 4 dollars more than the pen. One clue isn't enough to find both prices, but "
            "two clues together are. That's exactly what simultaneous equations do.",
            "Here's a puzzle. A pen and a notebook cost 10 dollars together, and the notebook "
            "costs 4 dollars more than the pen. One clue isn't enough to find both prices, but "
            "two clues together are. That's exactly what simultaneous equations do.",
            [
                _note("Pen + notebook = 10", "c1"),
                _note("Notebook - pen = 4", "c2"),
                _hl("c2", "two clues, two unknowns"),
            ],
        )

    def make_question(
        self, unit_id: str, difficulty: str, rng: Random, focus_misconception_id: str | None
    ) -> QuestionSpec:
        if unit_id == U_MEANING:
            return _meaning_question(rng, difficulty)
        if unit_id == U_ADD:
            return _combine_question(U_ADD, rng, difficulty, "add")
        if unit_id == U_SUB:
            hard = focus_misconception_id in (SIGN_ERROR, INCONSISTENT_OP)
            return _combine_question(U_SUB, rng, "hard" if hard else difficulty, "subtract")
        if unit_id == U_BACK:
            return _back_question(rng, difficulty)
        if unit_id == U_SCALE:
            return _scaling_question(rng, difficulty)
        return _solve_question(rng, difficulty, focus_misconception_id)

    def visual_question(self, unit_id: str, difficulty: str, rng: Random) -> QuestionSpec | None:
        """Answered on a graph when the unit was taught with one."""
        return _graph_question(rng, difficulty) if unit_id == U_MEANING else None

    # -- assessment --
    def assess(self, question: QuestionSpec, student_text: str) -> Assessment:
        found = answers.extract(student_text, XY)
        kind = question.kind
        if kind == "is_solution":
            return self._assess_choice(question, found)
        if found.is_empty:
            return Assessment(
                "unclear",
                found.unsupported
                or f"I couldn't spot an answer there. Try writing it like "
                f"${question.answer_example or 'x = ?'}$.",
                diagnosis="no_answer_found",
                method="rule",
            )
        if kind.startswith("combine"):
            return self._assess_combine(question, found)
        if kind == "scale":
            return self._assess_scale(question, found)
        if kind == "back_substitute":
            return self._assess_back(question, found)
        return self._assess_solve(question, found)

    @staticmethod
    def _assess_choice(q: QuestionSpec, found: answers.ExtractedAnswer) -> Assessment:
        if found.yes_no is None:
            return Assessment("unclear", "Just answer yes or no.", "no_answer_found", method="rule")
        said = "yes" if found.yes_no else "no"
        if said == q.key["answer"]:
            return Assessment("correct", "Correct.", correct_parts=["decision"], method="rule")
        if said == "yes":
            return Assessment(
                "incorrect",
                "Those values work in the first equation, but check the second one too.",
                diagnosis="checked_one_equation",
                missing_parts=["check second equation"],
                method="rule",
            )
        return Assessment(
            "incorrect",
            "Substitute carefully into both equations: the pair does fit both.",
            diagnosis="substitution_slip",
            method="rule",
        )

    def _assess_combine(self, q: QuestionSpec, found: answers.ExtractedAnswer) -> Assessment:
        expected = _de(q.key["expected"])
        coeffs = [c for e in found.equations if (c := answers.linear_coefficients(e, XY))]
        if not coeffs:
            return Assessment(
                "unclear",
                "Write the result as one equation, like $\\ldots x = \\ldots$.",
                "no_equation",
                method="rule",
            )
        student = coeffs[-1]
        if answers.proportional(student, expected):
            return Assessment("correct", "Correct.", correct_parts=["eliminated y", "constant"])
        diagnosis, misconception = _diagnose_combine(student, q.key)
        if diagnosis == "sign_error":
            return Assessment(
                "incorrect",
                "A negative term was treated as positive somewhere. Check each sign, especially "
                "when subtracting a negative.",
                diagnosis,
                misconception,
                0.85,
            )
        if diagnosis == "inconsistent_operation":
            return Assessment(
                "incorrect",
                "The left sides and right sides were combined with different operations. "
                "Whatever you do to the left sides, do the same to the right sides.",
                diagnosis,
                misconception,
                0.9,
            )
        if diagnosis == "wrong_operation":
            return Assessment(
                "incorrect",
                "That operation made $y$ bigger instead of cancelling it. Same signs: subtract. "
                "Opposite signs: add.",
                diagnosis,
                None,
                None,
            )
        if student[1] == 0 and expected[0] != 0:
            right_x = student[0] * expected[2] != 0 and student[0] == expected[0]
            if right_x or student[2] == expected[2]:
                part = "the right-hand side" if right_x else "the $x$ coefficient"
                return Assessment(
                    "partially_correct",
                    f"Nice, $y$ is gone. There's an arithmetic slip in {part}, though.",
                    "arithmetic",
                    correct_parts=["eliminated y"],
                    missing_parts=[part],
                )
        if student[1] != 0:
            return Assessment(
                "incorrect",
                "There's still a $y$ term, so $y$ hasn't been eliminated yet.",
                "not_eliminated",
                missing_parts=["eliminate y"],
            )
        return Assessment(
            "incorrect", "That equation doesn't follow from the two given ones.", "unknown"
        )

    @staticmethod
    def _assess_scale(q: QuestionSpec, found: answers.ExtractedAnswer) -> Assessment:
        e, expected, k = _de(q.key["e"]), _de(q.key["expected"]), q.key["k"]
        coeffs = [c for x in found.equations if (c := answers.linear_coefficients(x, XY))]
        if not coeffs:
            return Assessment(
                "unclear",
                "Write the new equation, like $\\ldots x + \\ldots y = \\ldots$.",
                "no_equation",
                method="rule",
            )
        s = coeffs[-1]
        negated = tuple(-v for v in s)
        if s == expected or negated == expected:
            return Assessment("correct", "Correct.", correct_parts=["every term multiplied"])
        for size in (1, 2):
            for keep in combinations(range(3), size):
                partial = tuple(e[i] if i in keep else expected[i] for i in range(3))
                if s == partial or negated == partial:
                    missed = {0: "the $x$ term", 1: "the $y$ term", 2: "the number on the right"}
                    names = " and ".join(missed[i] for i in keep)
                    return Assessment(
                        "incorrect",
                        f"Not every term was multiplied by ${k}$: look at {names}.",
                        "partial_scaling",
                        PARTIAL_SCALING,
                        0.9,
                        missing_parts=[missed[i] for i in keep],
                    )
        if answers.proportional(s, e):
            return Assessment(
                "partially_correct",
                f"That's a valid equation, but it wasn't multiplied by ${k}$.",
                "different_multiplier",
                correct_parts=["kept the balance"],
                missing_parts=[f"multiplier {k}"],
            )
        return Assessment("incorrect", f"Multiply each of the three terms by ${k}$.", "unknown")

    @staticmethod
    def _assess_back(q: QuestionSpec, found: answers.ExtractedAnswer) -> Assessment:
        x0, y0 = Fraction(q.key["x"]), Fraction(q.key["y"])
        values: dict[str, Fraction] = {}
        for e in found.equations:
            if sv := answers.solved_value(e):
                values[sv[0]] = sv[1]
        if "y" not in values and found.numbers and "x" not in values:
            values["y"] = found.numbers[-1]
        if "y" not in values:
            if values.get("x") == x0:
                return Assessment(
                    "partially_correct",
                    "That's $x$. Use it to find $y$.",
                    "restated_x",
                    INCOMPLETE,
                    0.6,
                    ["x"],
                    ["y"],
                )
            return Assessment(
                "unclear",
                "Give the value of $y$, like $y = \\ldots$.",
                "no_answer_found",
                method="rule",
            )
        y = values["y"]
        if y == y0:
            return Assessment("correct", "Correct.", correct_parts=["y"])
        a, b, c = _de(q.key["e"])
        if b and y == (c + a * x0) / b:
            return Assessment(
                "incorrect",
                "When you moved the number across the equals sign, its sign should change.",
                "sign_error",
                SIGN_ERROR,
                0.7,
            )
        if b and y == -y0:
            return Assessment(
                "incorrect",
                "Right size, wrong sign: check the sign of $y$.",
                "sign_slip",
                SIGN_ERROR,
                0.6,
            )
        return Assessment("incorrect", "Substitute again and check the arithmetic.", "arithmetic")

    @staticmethod
    def _assess_solve(q: QuestionSpec, found: answers.ExtractedAnswer) -> Assessment:
        x0, y0 = Fraction(q.key["x"]), Fraction(q.key["y"])
        e1, e2 = _de(q.key["e1"]), _de(q.key["e2"])
        values: dict[str, Fraction] = {}
        for e in found.equations:
            if sv := answers.solved_value(e):
                values[sv[0]] = sv[1]
        if not values and len(found.numbers) == 2:
            values = {"x": found.numbers[0], "y": found.numbers[1]}
        elif not values and len(found.numbers) == 1:
            values = {"x": found.numbers[0]}
        if not values:
            return Assessment(
                "unclear",
                "Give both values, like $x = \\ldots,\\ y = \\ldots$.",
                "no_answer_found",
                method="rule",
            )
        x, y = values.get("x"), values.get("y")
        if x == x0 and y == y0:
            return Assessment("correct", "Correct.", correct_parts=["x", "y"])
        if (x == x0 and y is None) or (y == y0 and x is None):
            got, need = ("x", "y") if x is not None else ("y", "x")
            return Assessment(
                "partially_correct",
                f"${got}$ is right. Now substitute it back to find ${need}$.",
                "incomplete",
                INCOMPLETE,
                0.9,
                [got],
                [need],
            )
        if x == y0 and y == x0:
            return Assessment(
                "incorrect", "Right numbers, swapped places: check which is $x$.", "swapped"
            )
        # Simulated mistakes on these exact numbers.
        for diagnosis, misconception, f1, f2 in _solve_variants(e1, e2):
            sol = _solve(f1, f2)
            if sol and (x is None or x == sol[0]) and (y is None or y == sol[1]):
                confidence = 0.85 if x is not None and y is not None else 0.6
                feedback = {
                    "sign_error": "A negative term seems to have been treated as positive. "
                    "Recheck the signs when you eliminate.",
                    "partial_scaling": "When you multiplied an equation, not every term was "
                    "multiplied. Check the number on the right.",
                }[diagnosis]
                return Assessment("incorrect", feedback, diagnosis, misconception, confidence)
        wrong_x = _inconsistent_x(e1, e2)
        if wrong_x is not None and x == wrong_x:
            return Assessment(
                "incorrect",
                "It looks like the left sides were subtracted but the right sides added (or "
                "the other way round). Use the same operation on both sides.",
                "inconsistent_operation",
                INCONSISTENT_OP,
                0.75,
            )
        if x is not None and y is not None:
            fits = [e for e in (e1, e2) if e[0] * x + e[1] * y == e[2]]
            if len(fits) == 1:
                return Assessment(
                    "incorrect",
                    "Those values fit one equation but not the other. Check them in both.",
                    "fits_one_equation",
                )
        right = [n for n, v, t in (("x", x, x0), ("y", y, y0)) if v == t]
        if right:
            other = "y" if right == ["x"] else "x"
            return Assessment(
                "partially_correct",
                f"${right[0]}$ is right, but ${other}$ isn't. Substitute "
                f"${right[0]}$ back carefully.",
                "second_value_wrong",
                correct_parts=right,
                missing_parts=[other],
            )
        return Assessment(
            "incorrect",
            "Those values don't satisfy the equations. Try eliminating one unknown first.",
            "unknown",
        )

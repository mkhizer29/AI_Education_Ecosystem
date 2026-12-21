"""Progressive hint text (P14). Pure functions: no database, no network.

Hints are rule-based and built from the question's server-side reference (reference steps,
known mistakes) and the misconception's concept, so they work without any AI provider. The
ladder is fixed by the contract:

1. conceptual nudge  ->  2. guided question  ->  3. explicit next step (never the full answer)

`build_hint` never states the value of an unknown the student has not found yet; a hint that
would do so falls back to generic wording. An LLM-backed generator can replace this module
behind the same `HintContext -> GeneratedHint` signature once a provider is chosen.
"""

import re
from dataclasses import dataclass

from sympy import Symbol

from app.contracts.curriculum import QuestionReference, ReferenceStep
from app.domains.learning.step_checker import Equation, UnsupportedStep, parse_step, same_step


@dataclass(frozen=True)
class Strategy:
    keywords: tuple[str, ...]
    concept: str
    question: str


# Matched against the first sentence of a reference step's explanation.
_STRATEGIES = (
    Strategy(
        ("multiply", "scale"),
        "You can multiply every term on both sides of an equation by the same number without "
        "changing what it means.",
        "Can you multiply one equation so that one unknown has the same size of coefficient in "
        "both equations?",
    ),
    Strategy(
        # Not "add"/"subtract": one-unknown steps ("Subtract 4 from both sides") are not
        # elimination. Every elimination step in the seed says "eliminate".
        ("eliminat",),
        "Elimination: combine the two equations so that one unknown cancels out.",
        "Compare the coefficients of {variables} in the two equations. Would adding or "
        "subtracting the equations make one of them cancel?",
    ),
    Strategy(
        ("substitut",),
        "Back-substitution: once you know one unknown, put its value into one of the original "
        "equations to find the other.",
        "Which of the original equations would be easiest to put your known value into?",
    ),
    Strategy(
        ("divide",),
        "To find an unknown, get it on its own on one side of the equation.",
        "What can you divide both sides by to leave the unknown on its own?",
    ),
    Strategy(
        ("both sides",),
        "Inverse operations: undo what is being done to the unknown by doing the opposite "
        "operation to both sides.",
        "What is being added, subtracted or multiplied with the unknown, and what opposite "
        "operation on both sides would undo it?",
    ),
    Strategy(
        ("rearrang", "solve", "collect"),
        "To find an unknown, get it on its own on one side of the equation.",
        "What do you need to add, subtract or divide on both sides to leave the unknown on its "
        "own?",
    ),
)
_DEFAULT_STRATEGY = Strategy(
    (),
    "Aim for an equation that contains only one unknown.",
    "What is the smallest step that gets you closer to an equation with only one unknown?",
)


@dataclass(frozen=True)
class RepairContext:
    """Set when the student asks about one of their incorrect steps."""

    misconception_id: str | None
    concept_description: str | None
    mistake_explanation: str | None


@dataclass(frozen=True)
class HintContext:
    level: int
    variables: list[str]
    final_answer: dict[str, str]
    solved: set[str]
    next_step: ReferenceStep | None
    repair: RepairContext | None = None


@dataclass(frozen=True)
class GeneratedHint:
    text: str
    misconception_id: str | None = None
    reveals_answer: bool = False


def next_reference_step(
    reference: QuestionReference, variables: list[str], correct: list[Equation]
) -> ReferenceStep | None:
    """The reference step after the furthest one the student's correct working already covers."""
    symbols = [Symbol(v) for v in variables]
    furthest = -1
    for position, step in enumerate(reference.reference_steps):
        try:
            expected = parse_step(step.expression, variables)
        except UnsupportedStep:
            continue
        if any(same_step(e, c, symbols) for e in expected for c in correct):
            furthest = position
    remaining = reference.reference_steps[furthest + 1 :]
    return remaining[0] if remaining else None


def _first_sentence(text: str) -> str:
    return re.split(r"(?<=[.!?])\s+", text.strip(), maxsplit=1)[0]


def _strategy(step: ReferenceStep | None) -> Strategy:
    if step is None:
        return _DEFAULT_STRATEGY
    sentence = _first_sentence(step.explanation).lower()
    return next(
        (s for s in _STRATEGIES if any(k in sentence for k in s.keywords)), _DEFAULT_STRATEGY
    )


def _join(names: list[str]) -> str:
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]


def reveals_unsolved_answer(text: str, ctx: HintContext) -> bool:
    for var, value in ctx.final_answer.items():
        if var in ctx.solved:
            continue
        if re.search(rf"\b{re.escape(var)}\s*=\s*{re.escape(value)}(?!\d|\.\d)", text, re.I):
            return True
    return False


def _explicit_next_step(ctx: HintContext, strategy: Strategy) -> str:
    if ctx.next_step is not None:
        text = f"Next step: {_first_sentence(ctx.next_step.explanation)}"
        if not reveals_unsolved_answer(text, ctx):
            return text
    return f"{_question(ctx, strategy)} Write that step down, then check it."


def _question(ctx: HintContext, strategy: Strategy) -> str:
    return strategy.question.format(variables=_join(ctx.variables))


def _finish_hint(ctx: HintContext, missing: list[str]) -> str:
    names = _join(missing)
    if ctx.level == 1:
        return f"Your working is nearly there. Make sure you have found {names}."
    if ctx.level == 2:
        return f"Which of your equations could you use to find {names}?"
    example = missing[0]
    return f"Use one of your equations to work out {names}, then write it as {example} = ..."


def build_hint(ctx: HintContext) -> GeneratedHint:
    missing = [v for v in ctx.variables if v not in ctx.solved]
    strategy = _strategy(ctx.next_step)

    if ctx.repair is not None:
        repair = ctx.repair
        if ctx.level == 1:
            nudge = repair.concept_description or (
                "Check that you did the same thing to every term on both sides."
            )
            text = f"Have another look at this step. {nudge}"
        elif ctx.level == 2:
            text = (
                f"A common slip at this point: {repair.mistake_explanation} "
                "Did that happen in your step?"
                if repair.mistake_explanation
                else "Check each term in turn: did you apply the same operation to every term on "
                "both sides of the equation?"
            )
        else:
            text = _explicit_next_step(ctx, strategy)
        return GeneratedHint(_safe(text, ctx), repair.misconception_id)

    if ctx.next_step is None and missing:
        return GeneratedHint(_safe(_finish_hint(ctx, missing), ctx))
    if ctx.next_step is None:
        return GeneratedHint("You have found every unknown. Check your answers in both equations.")

    if ctx.level == 1:
        text = strategy.concept
    elif ctx.level == 2:
        text = _question(ctx, strategy)
    else:
        text = _explicit_next_step(ctx, strategy)
    return GeneratedHint(_safe(text, ctx))


def _safe(text: str, ctx: HintContext) -> str:
    """Last line of defence: never send text that states an unknown the student hasn't found."""
    if reveals_unsolved_answer(text, ctx):
        return _DEFAULT_STRATEGY.question
    return text

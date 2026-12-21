"""P14 hint text: the ladder, repair hints and the never-reveal-the-answer guard (unit tests)."""

import json

import pytest

from app.contracts.curriculum import QuestionReference, ReferenceStep
from app.core.config import REPO_ROOT
from app.domains.learning.hint_generator import (
    HintContext,
    RepairContext,
    build_hint,
    next_reference_step,
    reveals_unsolved_answer,
)
from app.domains.learning.step_checker import parse_step

VARS = ["x", "y"]
_SEED_QUESTIONS = json.loads((REPO_ROOT / "backend/seed/curriculum.json").read_text("utf-8"))[
    "questions"
]
_QUESTIONS = {
    q["question_id"]: QuestionReference.model_validate(q["reference"]) for q in _SEED_QUESTIONS
}
_VARIABLES = {q["question_id"]: q["answer_variables"] for q in _SEED_QUESTIONS}
REF = _QUESTIONS["q_sle_001"]  # answer x = 3, y = 1


def ctx(level: int, solved: set[str] = frozenset(), step_index: int | None = 0, repair=None):
    return HintContext(
        level=level,
        variables=VARS,
        final_answer=REF.final_answer,
        solved=set(solved),
        next_step=REF.reference_steps[step_index] if step_index is not None else None,
        repair=repair,
    )


def eqs(*texts: str):
    return [eq for t in texts for eq in parse_step(t, VARS)]


def test_next_reference_step_tracks_progress() -> None:
    assert next_reference_step(REF, VARS, []).index == 0
    assert next_reference_step(REF, VARS, eqs("3x = 9")).index == 1
    assert next_reference_step(REF, VARS, eqs("x = 3")).index == 2
    assert next_reference_step(REF, VARS, eqs("x = 3", "y = 1")) is None
    # Original equations are not reference steps, so they don't count as progress.
    assert next_reference_step(REF, VARS, eqs("2x + y = 7")).index == 0


def test_ladder_gets_more_specific() -> None:
    texts = [build_hint(ctx(level)).text for level in (1, 2, 3)]
    assert texts[0].startswith("Elimination")
    assert texts[1].endswith("?") and "x and y" in texts[1]
    assert texts[2] == "Next step: Add the equations to eliminate y."
    assert len(set(texts)) == 3


@pytest.mark.parametrize("level", [1, 2, 3])
@pytest.mark.parametrize("question_id", sorted(_QUESTIONS))
def test_no_hint_reveals_an_unsolved_answer(question_id: str, level: int) -> None:
    ref, variables = _QUESTIONS[question_id], _VARIABLES[question_id]
    for position, step in enumerate(ref.reference_steps):
        solved = {
            v
            for s in ref.reference_steps[:position]
            for v in variables
            if s.expression == f"{v} = {ref.final_answer[v]}"
        }
        hint_ctx = HintContext(level, variables, ref.final_answer, solved, step)
        hint = build_hint(hint_ctx)
        assert not reveals_unsolved_answer(hint.text, hint_ctx), hint.text
        assert hint.reveals_answer is False


def test_level_three_falls_back_when_explanation_would_reveal() -> None:
    leaky = ReferenceStep(index=0, expression="x = 3", explanation="Write x = 3. Done.")
    hint_ctx = HintContext(3, VARS, REF.final_answer, set(), leaky)
    text = build_hint(hint_ctx).text
    assert "x = 3" not in text
    assert not reveals_unsolved_answer(text, hint_ctx)


def test_substitution_hint_may_mention_a_found_value() -> None:
    hint = build_hint(ctx(3, solved={"x"}, step_index=2))
    assert hint.text == "Next step: Substitute x = 3 into x - y = 2."


def test_finish_hints_name_the_missing_unknown() -> None:
    for level in (1, 2, 3):
        text = build_hint(ctx(level, solved={"x"}, step_index=None)).text
        assert "y" in text and "1" not in text


def test_all_solved_hint() -> None:
    assert "every unknown" in build_hint(ctx(1, solved={"x", "y"}, step_index=None)).text


def test_repair_hints_use_misconception_details() -> None:
    repair = RepairContext(
        misconception_id="misc_sle_sign_error_negative_term",
        concept_description="Combine the two equations so that one unknown cancels out.",
        mistake_explanation="Added -y as if it were +y, so y was not eliminated.",
    )
    first, second, third = (build_hint(ctx(level, repair=repair)) for level in (1, 2, 3))
    assert all(h.misconception_id == "misc_sle_sign_error_negative_term" for h in (first, second))
    assert "cancels out" in first.text
    assert "Added -y" in second.text
    assert third.text.startswith("Next step:")


def test_repair_hints_without_misconception_are_generic() -> None:
    repair = RepairContext(None, None, None)
    first, second = (build_hint(ctx(level, repair=repair)) for level in (1, 2))
    assert first.misconception_id is None
    assert "every term" in first.text and "every term" in second.text


def test_reveal_guard() -> None:
    hint_ctx = ctx(1)
    assert reveals_unsolved_answer("so x = 3 here", hint_ctx)
    assert reveals_unsolved_answer("Y=1", hint_ctx)
    assert reveals_unsolved_answer("Write x = 3.", hint_ctx)  # sentence full stop
    assert not reveals_unsolved_answer("x = 30", hint_ctx)
    assert not reveals_unsolved_answer("x = 3.5", hint_ctx)
    assert not reveals_unsolved_answer("x - y = 2", hint_ctx)
    assert not reveals_unsolved_answer("x = 3", ctx(1, solved={"x"}))


def test_one_unknown_steps_get_inverse_operation_hints_not_elimination() -> None:
    ref = _QUESTIONS["q_leq_002"]
    for step in ref.reference_steps[:2]:  # "Subtract 2x from both sides.", "Add 7 to ..."
        hint_ctx = HintContext(1, ["x"], ref.final_answer, set(), step)
        text = build_hint(hint_ctx).text
        assert text.startswith("Inverse operations"), text

"""Topic packs: the teachable content behind the adaptive engine.

A pack turns a curriculum topic into an ordered list of small units (one idea each). For every
unit it provides explanations in each teaching style, generates check questions with a
server-side answer key, a three-level hint ladder and a worked step, and assesses answers.

Board items use the whiteboard action shapes without `action_id` (the composer assigns IDs and
resolves `ref` / `target_ref` links within one message):
  {"type": "write_math", "latex", "label"?, "ref"?}   {"type": "write_text", "text", "ref"?}
  {"type": "highlight", "target_ref", "color"?, "note"?}   {"type": "clear"}
  {"type": "plot_function", ...}   {"type": "draw_geometry", ...}
"""

from dataclasses import asdict, dataclass, field
from random import Random
from typing import Any, Protocol

TEACHING_STYLES = ("step_by_step", "visual", "analogy", "socratic", "exam_technique")


@dataclass
class Explanation:
    text: str  # chat wording with inline $LaTeX$
    speech: str  # plain spoken wording
    board: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class Unit:
    unit_id: str
    title: str
    concept_id: str | None
    goal: str  # one sentence: what the student can do after this unit
    misconception_ids: list[str] = field(default_factory=list)
    independent: bool = False  # practice on your own: no worked example before the question


@dataclass
class QuestionSpec:
    unit_id: str
    kind: str
    prompt: str
    prompt_speech: str
    answer_format: str  # equation | values | number | choice | free_text
    variables: list[str]
    difficulty: str
    key: dict[str, Any]  # server-side only: answer key + data needed for diagnosis
    hints: list[Explanation]  # exactly 3 levels
    worked: Explanation  # shown after repeated wrong answers
    board: list[dict[str, Any]] = field(default_factory=list)
    choices: list[str] = field(default_factory=list)
    answer_example: str | None = None
    forbidden: list[str] = field(default_factory=list)  # strings that would reveal the answer
    interaction: dict[str, Any] | None = None  # QuestionInteraction (no answer inside)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @staticmethod
    def from_dict(data: dict[str, Any]) -> "QuestionSpec":
        hints = [Explanation(**h) for h in data["hints"]]
        worked = Explanation(**data["worked"])
        return QuestionSpec(**{**data, "hints": hints, "worked": worked})


@dataclass
class Assessment:
    verdict: str  # correct | partially_correct | incorrect | unclear
    feedback: str  # factual, personality-neutral, with inline $LaTeX$; never reveals the answer
    diagnosis: str | None = None
    misconception_id: str | None = None
    confidence: float | None = None
    correct_parts: list[str] = field(default_factory=list)
    missing_parts: list[str] = field(default_factory=list)
    method: str = "symbolic"
    # Re-teaching for a known mistake: said and drawn before a fresh question is asked.
    remediation: Explanation | None = None


class TopicPack(Protocol):
    def units(self) -> list[Unit]: ...

    def explain(self, unit_id: str, style: str) -> Explanation: ...

    def make_question(
        self, unit_id: str, difficulty: str, rng: Random, focus_misconception_id: str | None
    ) -> QuestionSpec: ...

    def assess(self, question: QuestionSpec, student_text: str) -> Assessment: ...

    def teaching_notes(self, unit_id: str) -> str: ...

"""Lesson blueprints: data-driven lessons for any subject (Biology, Chemistry, Physics, ...).

A blueprint is the teachable content of one lesson, in the order the tutor teaches it:

  welcome (greeting + hook story/analogy), then "Today's lesson: 1. ... 2. ..." on the board
  concepts[]: explain -> alternative explanation -> worked example(s) -> check questions
  practice[]: independent questions (no example first)
  recap

Revision notes: while a concept is first explained, the board builds a heading (the concept's
title) and one bullet per `key_points` entry (definitions, key terms, comparisons, exam points),
written in step with the explanation. The recap is a "Recap" heading with short bullets. Notes
always use the curriculum's own terms, whatever analogy the tutor speaks.

Blueprints come from three places, in this order:
  1. authored JSON in backend/seed/lessons/<lesson_id>.json (reviewed content),
  2. generated once by the language model from the curriculum and validated here,
  3. built from the curriculum's concepts as a last resort (works with no model).
Whatever the source, it is validated against `LessonBlueprint` before a student sees it, and the
chosen blueprint is stored in the session so the lesson stays the same across refreshes.

`BlueprintPack` teaches a blueprint through the same engine as the maths packs (same states,
hints, mastery and memory). Answers are checked offline: choices by letter/number/text, numbers
within a tolerance (units ignored), short answers by accepted phrases and keyword groups.
Known wrong answers map to the topic's misconceptions.
"""

import json
import re
from fractions import Fraction
from pathlib import Path
from random import Random
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.contracts.curriculum import TopicDetail
from app.core.config import BACKEND_DIR
from app.domains.instructor.replies import to_speech
from app.domains.tutor.topics.base import Assessment, Explanation, QuestionSpec, Unit

LESSONS_DIR = BACKEND_DIR / "seed" / "lessons"
MAX_BOARD = 8
MAX_POINTS = 5


class _Model(BaseModel):
    model_config = ConfigDict(extra="ignore")


class Block(_Model):
    """Something the tutor says (and optionally writes/draws while saying it)."""

    text: str = Field(min_length=1, max_length=900)
    speech: str | None = Field(default=None, max_length=900)
    board: list[dict[str, Any]] = Field(default_factory=list, max_length=MAX_BOARD)

    def explanation(self) -> Explanation:
        return Explanation(self.text, self.speech or "", list(self.board))


class Mistake(_Model):
    """A predictable wrong answer, linked to a curriculum misconception when there is one."""

    match: str = Field(min_length=1, max_length=120)
    feedback: str = Field(min_length=1, max_length=300)
    misconception_id: str | None = None
    # The mistake doesn't apply when the answer also contains one of these (e.g. "mitochondri"
    # for a "nucleus" mistake, so "the mitochondria, not the nucleus" isn't marked wrong).
    unless: list[str] = Field(default_factory=list, max_length=6)
    # Re-teach the idea (said and drawn), then ask a fresh question instead of hinting.
    remediate: Block | None = None


class DiagramTarget(_Model):
    """A part of `Check.figure` the student can click. `names` are accepted when typed/spoken."""

    part: str = Field(pattern=r"^[a-z][a-z0-9_]{0,15}$")
    names: list[str] = Field(min_length=1, max_length=6)
    label_x: float | None = None
    label_y: float | None = None


class Check(_Model):
    """`label`: click the right part of `figure` (lettered A, B, ... for the student). `answer` is
    one of the first target names; a mistake's `match` is the name of the part clicked."""

    kind: Literal["choice", "number", "short", "label"]
    figure: list[dict[str, Any]] = Field(default_factory=list, max_length=12)
    targets: list[DiagramTarget] = Field(default_factory=list, max_length=6)
    prompt: str = Field(min_length=1, max_length=500)
    speech: str | None = Field(default=None, max_length=500)
    choices: list[str] = Field(default_factory=list, max_length=6)
    answer: str = Field(min_length=1, max_length=200)
    accept: list[str] = Field(default_factory=list, max_length=12)
    keywords: list[list[str]] = Field(default_factory=list, max_length=6)
    tolerance: float = Field(default=0.0, ge=0)
    unit: str | None = Field(default=None, max_length=20)
    hints: list[Block] = Field(default_factory=list, max_length=3)
    solution: Block
    mistakes: list[Mistake] = Field(default_factory=list, max_length=6)
    board: list[dict[str, Any]] = Field(default_factory=list, max_length=MAX_BOARD)


NotePoint = Annotated[str, Field(min_length=2, max_length=110)]


class Concept(_Model):
    unit_id: str = Field(pattern=r"^unit_[a-z0-9_]+$", max_length=80)
    title: str = Field(min_length=1, max_length=80)
    concept_id: str | None = None
    goal: str = Field(min_length=1, max_length=300)
    # Revision notes for the board: short bullets in curriculum terms, no filler.
    key_points: list[NotePoint] = Field(default_factory=list, max_length=MAX_POINTS)
    explain: Block
    alternative: Block | None = None
    examples: list[Block] = Field(min_length=1, max_length=4)
    checks: list[Check] = Field(min_length=1, max_length=4)


class LessonBlueprint(_Model):
    lesson_id: str
    topic_id: str
    title: str = Field(min_length=1, max_length=120)
    welcome: Block
    concepts: list[Concept] = Field(min_length=1, max_length=6)
    practice: list[Check] = Field(min_length=1, max_length=4)
    recap: Block
    source: Literal["authored", "generated", "curriculum"] = "authored"


# --- Loading ------------------------------------------------------------------------------------
def load_authored(lesson_id: str | None) -> LessonBlueprint | None:
    if not lesson_id or not re.fullmatch(r"lesson_[a-z0-9_]+", lesson_id):
        return None
    path = LESSONS_DIR / f"{lesson_id}.json"
    if not path.is_file():
        return None
    return LessonBlueprint.model_validate(json.loads(path.read_text(encoding="utf-8")))


def validate(data: Any) -> LessonBlueprint | None:
    try:
        return LessonBlueprint.model_validate(data)
    except ValidationError:
        return None


def from_curriculum(
    topic: TopicDetail, lesson_id: str | None, title: str | None
) -> LessonBlueprint:
    """Last-resort lesson built only from curriculum text (no model, no authored file)."""
    concepts = topic.concepts or []
    blocks = []
    for c in concepts[:4]:
        words = [w for w in re.findall(r"[a-z]{4,}", c.description.lower())][:4]
        blocks.append(Concept(
            unit_id="unit_" + re.sub(r"[^a-z0-9]+", "_", c.concept_id.removeprefix("concept_")),
            title=c.name[:80], concept_id=c.concept_id, goal=c.description[:300],
            key_points=points_from(c.name, c.description),
            explain=Block(text=f"{c.name}: {c.description}"),
            examples=[Block(text=f"For example, in {topic.name.lower()}: {c.description}")],
            checks=[Check(
                kind="short", prompt=f"In your own words, what is {c.name.lower()}?",
                answer=c.description[:200], keywords=[[w] for w in words[:3]],
                solution=Block(text=c.description),
            )],
        ))  # fmt: skip
    if not blocks:
        blocks.append(Concept(
            unit_id="unit_" + re.sub(r"[^a-z0-9]+", "_", topic.topic_id.removeprefix("topic_")),
            title=topic.name[:80], goal=topic.description[:300],
            key_points=points_from(topic.name, topic.description),
            explain=Block(text=topic.description), examples=[Block(text=topic.description)],
            checks=[Check(kind="short", prompt=f"What is {topic.name.lower()} about?",
                          answer=topic.description[:200], solution=Block(text=topic.description),
                          keywords=[[w] for w in re.findall(r"[a-z]{5,}",
                                                             topic.description.lower())[:3]])],
        ))  # fmt: skip
    first = blocks[0].checks[0]
    return LessonBlueprint(
        lesson_id=lesson_id or "lesson_generated", topic_id=topic.topic_id,
        title=(title or topic.name)[:120],
        welcome=Block(text=f"Today we're learning {topic.name.lower()}. {topic.description}"),
        concepts=blocks, practice=[first],
        recap=Block(text="Recap: " + " ".join(c.goal for c in blocks)[:880]),
        source="curriculum",
    )  # fmt: skip


def points_from(name: str, description: str) -> list[str]:
    """Revision bullets from curriculum text: "Name: first clause", then any further sentences.
    Only the curriculum's own words, shortened at a clause boundary, never padded."""
    points = []
    for i, sentence in enumerate(s for s in _SENTENCE.split(description.strip()) if s.strip()):
        point = sentence.strip().rstrip(".")
        if i == 0 and name.lower() not in point.lower():
            point = f"{name}: {point[0].lower() + point[1:]}"
        points.append(_shorten(point, 110))
        if len(points) == 3:
            break
    return [p for p in points if len(p) >= 2]


def _shorten(text: str, limit: int) -> str:
    if len(text) <= limit:
        return text
    cut = text[:limit]
    for mark in (";", ",", " ("):
        if (at := cut.rfind(mark)) > limit // 2:
            return cut[:at].rstrip()
    return cut[: cut.rfind(" ")].rstrip()


_SENTENCE = re.compile(r"(?<=[.!?])\s+(?=[A-Z])")


# --- Answer reading ----------------------------------------------------------------------------
def _norm(text: str) -> str:
    text = text.lower().replace("₂", "2").replace("₃", "3").replace("−", "-")
    return re.sub(r"[^a-z0-9.+\-/ ]+", " ", text).strip()


def _words(text: str) -> set[str]:
    return set(_norm(text).split())


def _number(text: str) -> Fraction | None:
    m = re.search(r"-?\d+(?:\.\d+)?(?:\s*/\s*\d+)?", text.replace(",", ""))
    if not m:
        return None
    try:
        return Fraction(m.group(0).replace(" ", ""))
    except (ValueError, ZeroDivisionError):
        return None


def _choice_index(text: str, choices: list[str]) -> int | None:
    t = _norm(text)
    letters = "abcdef"
    m = re.fullmatch(r"(?:option\s+|answer\s+)?\(?([a-f])\)?\.?", t)
    if m and letters.index(m.group(1)) < len(choices):
        return letters.index(m.group(1))
    m = re.fullmatch(r"(?:option\s+|number\s+)?([1-6])", t)
    if m and int(m.group(1)) <= len(choices):
        return int(m.group(1)) - 1
    hits = [i for i, c in enumerate(choices) if _norm(c) and _norm(c) in t]
    if len(hits) == 1:
        return hits[0]
    exact = [i for i, c in enumerate(choices) if _norm(c) == t]
    return exact[0] if exact else None


def _keyword_share(text: str, groups: list[list[str]]) -> float:
    if not groups:
        return 0.0
    t = " " + _norm(text) + " "
    found = sum(any(f" {_norm(k)} " in t or (len(k) > 4 and _norm(k) in t) for k in g)
                for g in groups)  # fmt: skip
    return found / len(groups)


def _mistake(text: str, check: Check) -> Mistake | None:
    t = _norm(text)
    for m in check.mistakes:
        if any(_norm(u) and _norm(u) in t for u in m.unless):
            continue
        key = _norm(m.match)
        if check.kind == "number":
            a, b = _number(text), _number(m.match)
            if a is not None and b is not None and a == b:
                return m
        elif key and (key == t or f" {key} " in f" {t} "):
            return m
    return None


def _remediation(hit: Mistake | None) -> Explanation | None:
    return hit.remediate.explanation() if hit and hit.remediate else None


def _assess_label(check: Check, text: str) -> Assessment:
    """Which lettered part was clicked (or named)?"""
    letters = "ABCDEF"[: len(check.targets)]
    t = _norm(text)
    m = re.fullmatch(r"(?:part\s+|option\s+)?\(?([a-f])\)?\.?", t)
    index: int | None = None
    if m and m.group(1).upper() in letters:
        index = letters.index(m.group(1).upper())
    else:
        hits = [i for i, target in enumerate(check.targets)
                if any(_norm(n) and _norm(n) in t for n in target.names)]  # fmt: skip
        index = hits[0] if len(hits) == 1 else None
    if index is None:
        return Assessment(
            "unclear",
            f"Click one of the lettered parts ({', '.join(letters)}).",
            "no_answer_found",
            method="rule",
        )
    name = check.targets[index].names[0]
    if _norm(name) == _norm(check.answer):
        return Assessment("correct", "Correct.", correct_parts=["part"], method="rule")
    hit = next((x for x in check.mistakes if _norm(x.match) == _norm(name)), None)
    return Assessment(
        "incorrect",
        hit.feedback if hit else "That's a different part of the diagram.",
        "known_mistake" if hit else "wrong_part",
        hit.misconception_id if hit else None,
        0.8 if hit else None,
        method="rule",
        remediation=_remediation(hit),
    )


def assess_check(check: Check, text: str) -> Assessment:
    if check.kind == "label":
        return _assess_label(check, text)
    if check.kind == "choice":
        idx = _choice_index(text, check.choices)
        if idx is None:
            letters = ", ".join("ABCDEF"[i] for i in range(len(check.choices)))
            return Assessment(
                "unclear", f"Pick one of the options ({letters}).", "no_answer_found", method="rule"
            )
        chosen = check.choices[idx]
        if _norm(chosen) == _norm(check.answer):
            return Assessment("correct", "Correct.", correct_parts=["choice"], method="rule")
        hit = _mistake(chosen, check)
        return Assessment(
            "incorrect",
            hit.feedback if hit else "That option isn't right.",
            "known_mistake" if hit else "wrong_choice",
            hit.misconception_id if hit else None,
            0.8 if hit else None,
            method="rule",
            remediation=_remediation(hit),
        )
    if check.kind == "number":
        value, target = _number(text), _number(check.answer)
        if value is None or target is None:
            return Assessment(
                "unclear",
                "Give your answer as a number" + (f" (in {check.unit})." if check.unit else "."),
                "no_answer_found",
                method="rule",
            )
        if abs(float(value - target)) <= check.tolerance:
            return Assessment("correct", "Correct.", correct_parts=["value"], method="rule")
        hit = _mistake(text, check)
        if hit:
            return Assessment(
                "incorrect",
                hit.feedback,
                "known_mistake",
                hit.misconception_id,
                0.85,
                method="rule",
                remediation=_remediation(hit),
            )
        if target and abs(float(value) - float(target)) / abs(float(target)) < 0.05:
            return Assessment(
                "partially_correct",
                "Very close. Check your rounding.",
                "rounding",
                correct_parts=["method"],
                missing_parts=["precision"],
                method="rule",
            )
        return Assessment(
            "incorrect",
            "That's not the value I got. Check your working.",
            "wrong_value",
            method="rule",
        )
    # short answer
    if not text.strip():
        return Assessment("unclear", "Type a short answer.", "no_answer_found", method="rule")
    t = _norm(text)
    if t == _norm(check.answer) or any(t == _norm(a) for a in check.accept):
        return Assessment("correct", "Correct.", method="rule")
    share = _keyword_share(text, check.keywords)
    if any(_norm(a) and _norm(a) in t for a in [check.answer, *check.accept]) or share >= 0.999:
        return Assessment("correct", "Correct.", method="rule")
    hit = _mistake(text, check)
    if hit:
        return Assessment(
            "incorrect", hit.feedback, "known_mistake", hit.misconception_id, 0.8,
            method="rule", remediation=_remediation(hit),
        )  # fmt: skip
    if share >= 0.5:
        missing = [g[0] for g in check.keywords if not _keyword_share(text, [g])]
        return Assessment(
            "partially_correct",
            "Good start, but something is missing.",
            "partial_idea",
            missing_parts=missing,
            method="rule",
        )
    return Assessment("incorrect", "That's not quite it.", "unknown", method="rule")


def _has_figure(block: Block) -> bool:
    return any(item.get("type") in ("draw_figure", "draw_geometry", "plot_function")
               for item in block.board)  # fmt: skip


def _label_interaction(check: Check) -> dict[str, Any]:
    """The figure with neutral part ids and letters instead of names (names give it away)."""
    index = {p["id"]: i for i, p in enumerate(check.figure)}
    letter = {t.part: "ABCDEF"[i] for i, t in enumerate(check.targets)}
    at = {t.part: t for t in check.targets}
    parts = []
    for raw in check.figure:
        part = {k: v for k, v in raw.items() if k not in ("label", "label_x", "label_y")}
        part["id"] = f"p{index[raw['id']] + 1}"
        if raw["id"] in letter:
            part["label"] = letter[raw["id"]]
            part["label_x"] = at[raw["id"]].label_x
            part["label_y"] = at[raw["id"]].label_y
            part = {k: v for k, v in part.items() if v is not None}
        parts.append(part)
    return {
        "kind": "label_diagram",
        "visual": {"type": "draw_figure", "action_id": "wb_000", "title": "Click the right part",
                   "parts": parts},
        "targets": [{"value": letter[t.part], "part_id": f"p{index[t.part] + 1}"}
                    for t in check.targets],
    }  # fmt: skip


def _interaction(check: Check) -> dict[str, Any]:
    if check.kind == "label":
        return _label_interaction(check)
    if check.kind == "choice":
        pair = {_norm(c) for c in check.choices}
        two_way = pair in ({"yes", "no"}, {"true", "false"})
        return {"kind": "true_false" if two_way else "choice"}
    if check.kind == "number":
        return {"kind": "number", "unit": check.unit}
    return {"kind": "short_text"}


# --- Pack --------------------------------------------------------------------------------------
class BlueprintPack:
    """Teaches a `LessonBlueprint` with the shared engine (TopicPack protocol + extras)."""

    def __init__(self, blueprint: LessonBlueprint) -> None:
        self.blueprint = blueprint
        self._concepts = {c.unit_id: c for c in blueprint.concepts}
        self.practice_unit_id = (
            "unit_"
            + re.sub(r"[^a-z0-9]+", "_", blueprint.lesson_id.removeprefix("lesson_"))[:60]
            + "_practice"
        )

    # protocol
    def units(self) -> list[Unit]:
        units = [
            Unit(c.unit_id, c.title, c.concept_id, c.goal,
                 sorted({m.misconception_id for k in c.checks for m in k.mistakes
                         if m.misconception_id}))
            for c in self.blueprint.concepts
        ]  # fmt: skip
        units.append(Unit(self.practice_unit_id, "Independent practice", None,
                          "Answer a question on your own, with no example first.",
                          independent=True))  # fmt: skip
        return units

    def explain(self, unit_id: str, style: str) -> Explanation:
        concept = self._concepts.get(unit_id)
        if concept is None:
            return Explanation(
                "Now one on your own: no example this time. Take your time.",
                "Now one on your own. No example this time. Take your time.",
            )
        if style == "exam_technique":
            block = concept.examples[-1].explanation()
            lead = "Let's come at it through a real case. "
            return Explanation(
                lead + block.text, lead + (block.speech or to_speech(block.text)), block.board
            )
        if style == "visual" and _has_figure(concept.explain):
            return concept.explain.explanation()  # drawn again, part by part
        if style != "step_by_step" and concept.alternative is not None:
            return concept.alternative.explanation()
        return concept.explain.explanation()

    def styles_for(self, unit_id: str) -> list[str]:
        """Styles with their own wording here, so re-explaining never repeats the same words."""
        concept = self._concepts.get(unit_id)
        if concept is None:
            return ["step_by_step"]
        styles = ["step_by_step"]
        if concept.alternative is not None:
            styles.append("analogy")
        styles.append("exam_technique")
        if _has_figure(concept.explain):
            styles.append("visual")
        return styles

    def teaching_notes(self, unit_id: str) -> str:
        concept = self._concepts.get(unit_id)
        if concept is None:
            return "Independent practice on the whole lesson."
        return f"{concept.goal} {concept.explain.text}"[:600]

    def make_question(
        self, unit_id: str, difficulty: str, rng: Random, focus_misconception_id: str | None
    ) -> QuestionSpec:
        concept = self._concepts.get(unit_id)
        checks = concept.checks if concept else self.blueprint.practice
        if focus_misconception_id:
            focused = [k for k in checks if any(m.misconception_id == focus_misconception_id
                                                for m in k.mistakes)]  # fmt: skip
            checks = focused or checks
        check = checks[rng.randrange(len(checks))]
        return _spec(unit_id, check, difficulty)

    def question_at(
        self, unit_id: str, index: int, difficulty: str, avoid: str | None
    ) -> QuestionSpec:
        """The unit's checks in authored order: the first question asked is always the first
        check, and a fresh question is the next one (never the prompt in `avoid`)."""
        concept = self._concepts.get(unit_id)
        checks = concept.checks if concept else self.blueprint.practice
        ordered = [checks[(index + i) % len(checks)] for i in range(len(checks))]
        specs = [_spec(unit_id, c, difficulty) for c in ordered]
        return next((s for s in specs if s.prompt != avoid), specs[0])

    def assess(self, question: QuestionSpec, student_text: str) -> Assessment:
        return assess_check(Check.model_validate(question.key["check"]), student_text)

    # extras used by the engine / composer when present
    def key_terms(self) -> list[str]:
        """Answer keywords: the words a telling of this lesson must not lose or misplace."""
        checks = [*(k for c in self.blueprint.concepts for k in c.checks), *self.blueprint.practice]
        return [word for k in checks for group in k.keywords for word in group]

    def intro(self) -> Explanation:
        return self.blueprint.welcome.explanation()

    def example(self, unit_id: str, index: int) -> Explanation | None:
        concept = self._concepts.get(unit_id)
        if concept is None:
            return None
        return concept.examples[index % len(concept.examples)].explanation()

    def facts(self) -> list[str]:
        """Every checked sentence the lesson teaches (key points first), to answer side
        questions from when no language model is available."""
        out: list[str] = []
        for c in self.blueprint.concepts:
            out += list(c.key_points)
            for block in [c.explain, c.alternative, *c.examples]:
                if block is not None:
                    out += [x for x in _SENTENCE.split(block.text) if x.strip()]
        out += [x for x in _SENTENCE.split(self.blueprint.recap.text) if x.strip()]
        return out

    def agenda(self) -> Explanation:
        """What we'll cover, said and written as the first notes ("Today's lesson", 1., 2.)."""
        titles = [c.title for c in self.blueprint.concepts]
        board: list[dict[str, Any]] = [{"type": "write_text", "text": "Today's lesson",
                                        "style": "heading"}]  # fmt: skip
        board += [{"type": "write_text", "text": f"{i}. {t}"} for i, t in enumerate(titles, 1)]
        named = [_mid(t) for t in titles]
        if len(named) == 1:
            said = f"Just one idea today: {named[0]}."
        elif len(named) == 2:
            said = f"First, {named[0]}. Then, {named[1]}."
        else:
            said = (f"First, {named[0]}. Then, {', then '.join(named[1:-1])}. "
                    f"And finally, {named[-1]}.")  # fmt: skip
        return Explanation(said, to_speech(said), board)

    def notes(self, unit_id: str) -> list[dict[str, Any]]:
        """The concept's revision notes: its title as a heading, then one bullet per key point."""
        concept = self._concepts.get(unit_id)
        if concept is None:
            return []
        return [
            {"type": "write_text", "text": concept.title, "style": "heading"},
            *({"type": "write_text", "text": p, "style": "bullet"} for p in concept.key_points),
        ]

    def recap(self) -> Explanation:
        """The recap as notes: a "Recap" heading and short bullets (the authored recap lines, or
        each concept's first key point)."""
        block = self.blueprint.recap.explanation()
        items = list(block.board)
        if not any(a.get("type") == "write_text" for a in items):
            items += [{"type": "write_text", "text": c.key_points[0] if c.key_points else c.title}
                      for c in self.blueprint.concepts]  # fmt: skip
        board = [{"type": "write_text", "text": "Recap", "style": "heading"}]
        board += [{**a, "style": "bullet"} if a.get("type") == "write_text" else a for a in items]
        return Explanation(block.text, block.speech, board)


def _mid(title: str) -> str:
    """A title inside a sentence: "Inside an animal cell" -> "inside an animal cell" (keeps "DNA
    ...", "Newton's ...")."""
    first = title.split(" ", 1)[0]
    return title if first.isupper() or "'" in first else title[0].lower() + title[1:]


def _spec(unit_id: str, check: Check, difficulty: str) -> QuestionSpec:
    hints = [h.explanation() for h in check.hints] or [
        Explanation(
            "Look back at the explanation on the board.",
            "Look back at the explanation on the board.",
        )
    ]
    while len(hints) < 3:
        hints.append(hints[-1])
    prompt = check.prompt
    if check.kind == "choice":
        prompt += "\n" + "\n".join(f"{'ABCDEF'[i]}. {c}" for i, c in enumerate(check.choices))
    choices = list(check.choices)
    if check.kind == "label":
        choices = list("ABCDEF"[: len(check.targets)])
    fmt = {"choice": "choice", "label": "choice", "number": "number", "short": "free_text"}[
        check.kind
    ]
    example = {
        "choice": None,
        "label": None,
        "number": f"a number{f' in {check.unit}' if check.unit else ''}",
        "short": "a short answer",
    }[check.kind]
    forbidden = (
        [check.answer] if check.kind not in ("choice", "label") and len(check.answer) >= 3 else []
    )
    return QuestionSpec(
        unit_id=unit_id, kind=f"bp_{check.kind}", prompt=prompt,
        prompt_speech=check.speech or check.prompt, answer_format=fmt, variables=[],
        difficulty=difficulty, key={"check": check.model_dump(mode="json")},
        hints=hints[:3], worked=check.solution.explanation(), board=list(check.board),
        choices=choices, answer_example=example, forbidden=forbidden,
        interaction=_interaction(check),
    )  # fmt: skip


BLUEPRINT_SCHEMA_HINT = Path(__file__).name  # referenced in docs

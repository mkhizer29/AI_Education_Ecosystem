"""Plans a lesson blueprint for a topic that has no authored lesson, using the language model.

One model call when a session opens. The output must validate as a `LessonBlueprint` (shape,
lengths, board items, choices that contain the answer); anything invalid falls back to the
curriculum-built blueprint, so a lesson always starts. Board items the browser can't draw are
dropped later by the composer's own validation.
"""

import json
import logging
import re
from dataclasses import dataclass
from typing import Any

from app.contracts.curriculum import Lesson, TopicDetail
from app.domains.tutor.blueprint import LessonBlueprint, from_curriculum, validate

logger = logging.getLogger("app.tutor")

PLANNER_MAX_TOKENS = 3500

_BLOCK = {
    "type": "object",
    "properties": {
        "text": {"type": "string"},
        "speech": {"type": "string"},
        "board": {"type": "array", "items": {"type": "object"}},
    },
    "required": ["text"],
}
_CHECK = {
    "type": "object",
    "properties": {
        "kind": {"type": "string", "enum": ["choice", "number", "short"]},
        "prompt": {"type": "string"},
        "choices": {"type": "array", "items": {"type": "string"}},
        "answer": {"type": "string"},
        "accept": {"type": "array", "items": {"type": "string"}},
        "keywords": {"type": "array", "items": {"type": "array", "items": {"type": "string"}}},
        "tolerance": {"type": "number"},
        "unit": {"type": "string"},
        "hints": {"type": "array", "items": _BLOCK},
        "solution": _BLOCK,
        "mistakes": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "match": {"type": "string"},
                    "feedback": {"type": "string"},
                    "misconception_id": {"type": "string"},
                },
                "required": ["match", "feedback"],
            },
        },
    },
    "required": ["kind", "prompt", "answer", "solution"],
}
PLAN_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "welcome": _BLOCK,
        "concepts": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "unit_id": {"type": "string"},
                    "title": {"type": "string"},
                    "concept_id": {"type": "string"},
                    "goal": {"type": "string"},
                    "key_points": {"type": "array", "items": {"type": "string"}},
                    "explain": _BLOCK,
                    "alternative": _BLOCK,
                    "examples": {"type": "array", "items": _BLOCK},
                    "checks": {"type": "array", "items": _CHECK},
                },
                "required": ["unit_id", "title", "goal", "explain", "examples", "checks"],
            },
        },
        "practice": {"type": "array", "items": _CHECK},
        "recap": _BLOCK,
    },
    "required": ["title", "welcome", "concepts", "practice", "recap"],
}

SYSTEM = """\
You plan a short, one-to-one lesson for a secondary-school student (Cambridge IGCSE level).
Write content that is scientifically and mathematically correct; never invent syllabus codes.

Structure (JSON matching the schema):
- welcome: greet the student and open with a short, vivid everyday story or analogy that makes
  the topic matter (2-3 sentences).
- concepts: 2 or 3 concepts, in teaching order, each ONE idea:
  - explain: 2-4 short sentences, with board items that write the key words or formula.
  - key_points: 2-4 revision-note bullets written on the board as the idea is explained, each
    under 100 characters: a definition, key term, comparison or exam point, in the exact
    curriculum terms (never an analogy), with no filler words.
  - alternative: the same idea explained a different way (an analogy or a picture).
  - examples: 1-2 worked examples, each written step by step on the board.
  - checks: 1-2 check questions. kind "choice" (3-4 options; answer = the exact correct option
    text), "number" (answer = the number only; put the unit in "unit"), or "short" (answer = a
    model answer; keywords = groups of synonyms a correct answer must mention).
    Give 3 hints (nudge, guided question, explicit next step but not the answer), a solution,
    and mistakes = common wrong answers with kind feedback (use the given misconception IDs).
- practice: 1-2 independent questions covering the whole lesson (same format as checks).
- recap: 2-3 sentences summarising what was learned.

Board items (each an object): {"type":"write_text","text":"..."}, {"type":"write_math",
"latex":"KaTeX without dollar signs","label":"optional"}, {"type":"highlight","target_ref":"r1",
"color":"yellow|green|red|blue","note":"..."} pointing at an earlier item that has "ref":"r1",
{"type":"plot_function","title":"...","functions":[{"expression":"2*x+1"}],
"x_range":[-10,10],"y_range":[-10,10]} for graphs. Up to 6 items per block.
Speech: plain words (no LaTeX), the way a teacher would say it aloud.
Keep every text short and friendly. Use unit_id values like "unit_<short_name>"."""


def _user_prompt(topic: TopicDetail, lesson: Lesson | None) -> str:
    lines = [
        f"Subject: {topic.subject.name} ({topic.qualification.name})",
        f"Topic: {topic.name}: {topic.description}",
    ]
    if lesson:
        lines.append(f"Lesson: {lesson.title}. Summary: {lesson.summary}")
    if topic.objectives:
        lines.append("Objectives: " + "; ".join(o.description for o in topic.objectives))
    if topic.concepts:
        lines.append(
            "Concepts (use these concept_id values): "
            + "; ".join(f"{c.concept_id} = {c.name}: {c.description}" for c in topic.concepts)
        )
    if topic.misconceptions:
        lines.append(
            "Common misconceptions (use these misconception_id values in mistakes): "
            + "; ".join(f"{m.misconception_id} = {m.label}" for m in topic.misconceptions)
        )
    return "\n".join(lines)


def _clean(data: dict[str, Any], topic: TopicDetail, lesson_id: str | None) -> dict[str, Any]:
    """Repair what models commonly get slightly wrong, before strict validation."""
    known_concepts = {c.concept_id for c in topic.concepts}
    known_miscs = {m.misconception_id for m in topic.misconceptions}
    data = {**data, "lesson_id": lesson_id or "lesson_generated", "topic_id": topic.topic_id,
            "source": "generated"}  # fmt: skip
    seen: set[str] = set()
    for i, concept in enumerate(data.get("concepts") or []):
        raw = re.sub(r"[^a-z0-9_]+", "_", str(concept.get("unit_id") or f"part_{i + 1}").lower())
        unit_id = raw if raw.startswith("unit_") else f"unit_{raw}"
        while unit_id in seen:
            unit_id += "_b"
        seen.add(unit_id)
        concept["unit_id"] = unit_id[:80]
        points = concept.get("key_points")
        concept["key_points"] = [
            " ".join(str(x).split()) for x in (points if isinstance(points, list) else [])
            if 2 <= len(" ".join(str(x).split())) <= 110
        ][:5]  # fmt: skip
        if concept.get("concept_id") not in known_concepts:
            concept["concept_id"] = None
        for check in [*(concept.get("checks") or []), *(data.get("practice") or [])]:
            _clean_check(check, known_miscs)
    return data


def _clean_check(check: dict[str, Any], known_miscs: set[str]) -> None:
    for m in check.get("mistakes") or []:
        if m.get("misconception_id") not in known_miscs:
            m["misconception_id"] = None
    if check.get("kind") == "choice":
        choices = [str(c) for c in check.get("choices") or []]
        if check.get("answer") not in choices and choices:
            # Models sometimes answer with a letter ("B") or index ("2").
            ans = str(check.get("answer") or "").strip().upper().rstrip(".")
            if len(ans) == 1 and ans in "ABCDEF" and "ABCDEF".index(ans) < len(choices):
                check["answer"] = choices["ABCDEF".index(ans)]
            elif ans.isdigit() and 0 < int(ans) <= len(choices):
                check["answer"] = choices[int(ans) - 1]


def _consistent(bp: LessonBlueprint) -> bool:
    for concept in bp.concepts:
        for check in [*concept.checks, *bp.practice]:
            if check.kind == "choice" and check.answer not in check.choices:
                return False
            if check.kind == "number":
                try:
                    float(check.answer.replace(",", ""))
                except ValueError:
                    return False
    return True


@dataclass
class PlanOutcome:
    """The blueprint the student is taught, and why a planned one wasn't used (if it wasn't)."""

    blueprint: LessonBlueprint
    fallback_reason: str | None = None


def plan_lesson(model: Any, topic: TopicDetail, lesson: Lesson | None) -> LessonBlueprint:
    """A validated blueprint for this lesson; never raises."""
    return plan(model, topic, lesson).blueprint


def plan(
    model: Any, topic: TopicDetail, lesson: Lesson | None, objective: str | None = None
) -> PlanOutcome:
    """Plan a lesson (around `objective` when given); never raises. Every way planning can fail
    falls back to the curriculum-built lesson and says why, so the failure is visible."""
    lesson_id = lesson.lesson_id if lesson else None
    fallback = from_curriculum(topic, lesson_id, lesson.title if lesson else None)
    if model is None:
        return PlanOutcome(fallback, "no language model is configured")
    prompt = _user_prompt(topic, lesson)
    if objective:
        prompt += (
            f"\nFocus objective (plan the whole lesson so the student can do this): {objective}"
        )
    try:
        raw = model.generate(
            system=SYSTEM,
            messages=[{"role": "user", "content": prompt}],
            schema=PLAN_SCHEMA,
            max_tokens=PLANNER_MAX_TOKENS,
        )
        data = json.loads(raw)
    except TypeError:
        # a model without schema support (e.g. a test double)
        return PlanOutcome(fallback, "the language model can't plan lessons")
    except Exception as exc:  # provider errors, bad JSON: the curriculum lesson still works
        logger.warning("Lesson planning failed (%s); using the curriculum lesson", exc)
        reason = "the planned lesson wasn't valid JSON" if isinstance(exc, ValueError) else (
            f"the language model was unavailable ({type(exc).__name__})"
        )  # fmt: skip
        return PlanOutcome(fallback, reason)
    if not isinstance(data, dict):
        return PlanOutcome(fallback, "the planned lesson had the wrong shape")
    blueprint = validate(_clean(data, topic, lesson_id))
    if blueprint is None or not _consistent(blueprint):
        logger.warning("Planned lesson failed validation; using the curriculum lesson")
        return PlanOutcome(fallback, "the planned lesson failed validation")
    logger.info("Planned a %d-part lesson for %s", len(blueprint.concepts), topic.topic_id)
    return PlanOutcome(blueprint)

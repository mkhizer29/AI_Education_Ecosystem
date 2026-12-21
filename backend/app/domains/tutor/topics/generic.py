"""Fallback pack for topics without a hand-built pack: one unit per curriculum concept.

Questions are open "explain in your own words" checks marked against the concept description
by key-term overlap (method `rule`). Good enough to keep the adaptive loop working for any new
seeded topic; topics that matter get a real pack like `sle.py`.
"""

import re
from random import Random

from app.contracts.curriculum import TopicDetail
from app.domains.tutor.topics.base import Assessment, Explanation, QuestionSpec, Unit

_STOP = set(
    "the a an of to and or in on for by with is are be it its this that one two so as at from "
    "into each every same then when if your you their them can".split()
)


def _terms(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z]{3,}", text.lower()) if w not in _STOP}


def _slug(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", value.lower()).strip("_")[:60] or "concept"


class GenericPack:
    def __init__(self, topic: TopicDetail) -> None:
        self.topic = topic
        self._units = [
            Unit(
                f"unit_{_slug(c.concept_id.removeprefix('concept_'))}",
                c.name,
                c.concept_id,
                c.description,
            )
            for c in topic.concepts
        ] or [
            Unit(
                f"unit_{_slug(topic.topic_id.removeprefix('topic_'))}",
                topic.name,
                None,
                topic.description,
            )
        ]
        self._by_id = {u.unit_id: u for u in self._units}

    def units(self) -> list[Unit]:
        return list(self._units)

    def teaching_notes(self, unit_id: str) -> str:
        return self._by_id[unit_id].goal

    def explain(self, unit_id: str, style: str) -> Explanation:
        unit = self._by_id[unit_id]
        lead = {
            "analogy": "Here's a way to picture it. ",
            "exam_technique": "For the exam, remember this: ",
            "socratic": "Let's think about it together. ",
        }.get(style, "")
        text = f"{lead}{unit.title}: {unit.goal}"
        return Explanation(text, text, [{"type": "write_text", "text": unit.title[:300]}])

    def make_question(
        self, unit_id: str, difficulty: str, rng: Random, focus_misconception_id: str | None
    ) -> QuestionSpec:
        unit = self._by_id[unit_id]
        prompt = f'In your own words, what is the key idea of "{unit.title}"?'
        hint = Explanation(f"Think about this: {unit.goal}", f"Think about this: {unit.goal}")
        return QuestionSpec(
            unit_id=unit_id, kind="explain", prompt=prompt, prompt_speech=prompt,
            answer_format="free_text", variables=[], difficulty=difficulty,
            key={"terms": sorted(_terms(unit.goal))},
            hints=[hint, hint, hint], worked=Explanation(unit.goal, unit.goal),
        )  # fmt: skip

    def assess(self, question: QuestionSpec, student_text: str) -> Assessment:
        wanted = set(question.key.get("terms") or [])
        got = _terms(student_text) & wanted
        share = len(got) / len(wanted) if wanted else 0.0
        if share >= 0.5:
            return Assessment("correct", "That captures the idea.", method="rule")
        if share >= 0.25:
            return Assessment(
                "partially_correct", "You're partly there.", "partial_idea", method="rule"
            )
        return Assessment(
            "incorrect", "That's not quite the key idea yet.", "unknown", method="rule"
        )

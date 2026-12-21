"""Handwriting recognition for past-paper analysis (E03, FYP-30). Owner: Khizer.

A recogniser reads a page image (the PNG a student submitted with an ink snapshot) and returns
the lines of working it can see, each with a confidence and a vertical band on the page. The
analysis service never marks a line below `RECOGNITION_CONFIDENCE_GATE`: the student confirms
it first, so a misread never turns into an invented error.

The only adapter is a Groq vision model (`VISION_MODEL`, using `LLM_API_KEY`). With no model
configured, `get_handwriting_recognizer` returns None and handwriting analysis answers
`recognition_unavailable`. Tests override the dependency with a fake.
"""

import base64
import json
import logging
from dataclasses import dataclass, field
from typing import Any, Protocol

from app.core.ai import ai_status
from app.core.config import Settings
from app.core.telemetry import observe_ai_call
from app.domains.teacher.providers import (
    ProviderError,
    _groq_client,
    _translate_groq_error,
)

logger = logging.getLogger("app.papers.recognition")

MAX_RECOGNISED_LINES = 30
MAX_OUTPUT_TOKENS = 1500


@dataclass(frozen=True)
class RecognisedLine:
    text: str
    confidence: float
    top: float | None = None
    bottom: float | None = None


class HandwritingRecognizer(Protocol):
    name: str
    model: str

    def recognise(
        self, image_png: bytes, *, variables: list[str], band: tuple[float, float] | None
    ) -> list[RecognisedLine]:
        """Lines of working on the page, top to bottom. `band` limits reading to a question."""
        ...


SYSTEM_PROMPT = """You read a student's handwritten maths working from a photo of an exam page.
Return only what is written by hand (ink), one entry per line of working, top to bottom. Ignore
the printed question text. Write each line in plain text: numbers, the unknowns, + - * / ^,
brackets and "=", for example "3x + 2y = 12" or "x = 2, y = 3". Never fix, complete or solve
anything: copy what the student wrote, including mistakes. For each line give your confidence
(0 to 1) that you read every symbol correctly; use a low value for anything smudged, crossed
out, ambiguous or partly hidden. Give each line's top and bottom as fractions of the page
height (0 = top of the page, 1 = bottom)."""

RESPONSE_SCHEMA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "required": ["lines"],
    "properties": {
        "lines": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["text", "confidence", "top", "bottom"],
                "properties": {
                    "text": {"type": "string"},
                    "confidence": {"type": "number"},
                    "top": {"type": "number"},
                    "bottom": {"type": "number"},
                },
            },
        }
    },
}


def _fraction(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return min(1.0, max(0.0, number))


def parse_lines(data: Any) -> list[RecognisedLine]:
    """Validate the model's JSON. Anything malformed counts as unreadable (confidence 0)."""
    if not isinstance(data, dict) or not isinstance(data.get("lines"), list):
        raise ProviderError("bad_response", "The handwriting reader returned the wrong format.")
    lines: list[RecognisedLine] = []
    for item in data["lines"][:MAX_RECOGNISED_LINES]:
        if not isinstance(item, dict):
            continue
        text = " ".join(str(item.get("text") or "").split())[:300]
        if not text:
            continue
        top, bottom = _fraction(item.get("top")), _fraction(item.get("bottom"))
        if top is None or bottom is None or bottom <= top:
            top = bottom = None
        lines.append(
            RecognisedLine(
                text=text,
                confidence=_fraction(item.get("confidence")) or 0.0,
                top=top,
                bottom=bottom,
            )
        )
    return lines


@dataclass
class GroqHandwritingRecognizer:
    api_key: str
    model: str
    name: str = "groq"
    client: Any = field(default=None, repr=False)

    def recognise(
        self, image_png: bytes, *, variables: list[str], band: tuple[float, float] | None
    ) -> list[RecognisedLine]:
        import groq

        if self.client is None:  # built on first use: no network work when the app starts
            self.client = _groq_client(self.api_key, interactive=True)
        where = (
            f"Only read working between {band[0]:.2f} and {band[1]:.2f} of the page height."
            if band
            else "Read all handwritten working on the page."
        )
        prompt = f"{where} The unknowns are: {', '.join(variables) or 'none'}."
        image_url = "data:image/png;base64," + base64.b64encode(image_png).decode("ascii")
        try:
            with observe_ai_call("paper_handwriting", "llm", self.name, self.model) as call:
                response = self.client.chat.completions.create(
                    model=self.model,
                    messages=[
                        {"role": "system", "content": SYSTEM_PROMPT},
                        {
                            "role": "user",
                            "content": [
                                {"type": "text", "text": prompt},
                                {"type": "image_url", "image_url": {"url": image_url}},
                            ],
                        },
                    ],
                    response_format={"type": "json_object"},
                    temperature=0,
                    max_completion_tokens=MAX_OUTPUT_TOKENS,
                )
                call.usage(response)
        except groq.APIError as exc:
            raise _translate_groq_error(exc, "handwriting reader") from exc
        choice = response.choices[0]
        if choice.finish_reason == "length":
            raise ProviderError("bad_response", "The handwriting reader's answer was cut off.")
        try:
            data = json.loads(choice.message.content or "")
        except json.JSONDecodeError as exc:
            raise ProviderError("bad_response", "The handwriting reader sent bad JSON.") from exc
        return parse_lines(data)


def build_recognizer(settings: Settings) -> HandwritingRecognizer | None:
    """The configured recogniser, or None when handwriting recognition is off."""
    model = settings.vision_model.strip()
    provider = settings.llm_provider.strip().lower()
    if not model or provider != "groq" or not ai_status(settings).llm.configured:
        return None
    return GroqHandwritingRecognizer(api_key=settings.llm_api_key, model=model)

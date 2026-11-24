"""Turns the model's raw output into validated instructor message content.

The model is asked for JSON matching `REPLY_SCHEMA`. Whatever comes back is checked here
before anything is stored or returned:

* `text` must be non-empty — otherwise the reply is unusable and nothing is saved.
* `speech_text` must be plain words; if it contains LaTeX or symbols it is rebuilt from `text`.
* Board items become contract `WhiteboardAction`s with server-assigned IDs (`wb_001`, ...).
  Invalid items are dropped (empty or unbalanced LaTeX, highlights pointing at unknown or
  cleared items) and every surviving action is validated against the contract model.
* If the output isn't valid JSON (e.g. cut off at the token limit) the explanation text is
  recovered when possible and returned with no whiteboard actions — never invented ones.
"""

import json
import logging
import re
from dataclasses import dataclass, field
from typing import Any

from pydantic import TypeAdapter, ValidationError

from app.contracts.instructor import WhiteboardAction

logger = logging.getLogger("app.instructor")

MAX_BOARD_ACTIONS = 12
MAX_BOARD_LATEX = 300
MAX_BOARD_TEXT = 300
HIGHLIGHT_COLORS = ("yellow", "green", "red", "blue")

_STR = {"type": "string"}
REPLY_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "text": _STR,
        "speech_text": _STR,
        "board": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "kind": {"type": "string", "enum": ["math", "text", "highlight", "clear"]},
                    "ref": _STR,
                    "latex": _STR,
                    "label": _STR,
                    "text": _STR,
                    "target_ref": _STR,
                    "color": {"type": "string", "enum": [*HIGHLIGHT_COLORS, ""]},
                    "note": _STR,
                },
                "required": [
                    "kind",
                    "ref",
                    "latex",
                    "label",
                    "text",
                    "target_ref",
                    "color",
                    "note",
                ],
                "additionalProperties": False,
            },
        },
    },
    "required": ["text", "speech_text", "board"],
    "additionalProperties": False,
}

_ACTION = TypeAdapter(WhiteboardAction)


class UnusableReplyError(Exception):
    """The model produced nothing that can be shown to the student."""


@dataclass
class InstructorReply:
    text: str
    speech_text: str
    whiteboard_actions: list[dict[str, Any]] = field(default_factory=list)
    used_fallback: bool = False


# --- Speech text -------------------------------------------------------------------------

_LATEX_WORDS = [
    (r"\\left|\\right", ""),
    (r"\\(?:times|cdot)", " times "),
    (r"\\div", " divided by "),
    (r"\\pm", " plus or minus "),
    (r"\\(?:neq|ne)\b", " is not equal to "),
    (r"\\(?:leq|le)\b", " is less than or equal to "),
    (r"\\(?:geq|ge)\b", " is greater than or equal to "),
    (r"\\(?:Rightarrow|implies|therefore)", " so "),
    (r"\\(?:quad|qquad|,|;|:)", ", "),
    (r"\\text\{([^{}]*)\}", r" \1 "),
    (r"\\sqrt\{([^{}]*)\}", r" the square root of \1 "),
    (r"\\frac\{([^{}]*)\}\{([^{}]*)\}", r" \1 over \2 "),
    (r"\^\{2\}|\^2(?!\d)", " squared "),
    (r"\^\{3\}|\^3(?!\d)", " cubed "),
    (r"\^\{([^{}]*)\}", r" to the power \1 "),
    (r"\^(\w)", r" to the power \1 "),
    (r"<", " is less than "),
    (r">", " is greater than "),
    (r"=", " equals "),
    (r"\+", " plus "),
    (r"(?<=[\w)}\s])-(?=[\w({\s\\])", " minus "),
    (r"^\s*-", " negative "),
    (r"\\[a-zA-Z]+", " "),
    (r"[{}]", " "),
]


def latex_to_words(latex: str) -> str:
    out = latex
    for pattern, repl in _LATEX_WORDS:
        out = re.sub(pattern, repl, out)
    return re.sub(r"\s+", " ", out).strip()


def to_speech(text: str) -> str:
    """Plain spoken form of chat text: math read as words, Markdown removed."""
    spoken = re.sub(r"\$\$([^$]+)\$\$|\$([^$\n]+)\$", lambda m: latex_to_words(m[1] or m[2]), text)
    spoken = re.sub(r"[*_`#>|]+", "", spoken)
    spoken = spoken.replace("$", "").replace("\\", " ")
    return re.sub(r"[ \t]+", " ", spoken).strip()


def _is_plain_speech(value: str) -> bool:
    return bool(value.strip()) and not re.search(r"[$\\^{}]", value)


# --- Whiteboard actions ------------------------------------------------------------------


def _clean_latex(raw: str) -> str | None:
    latex = raw.strip()
    for open_, close in (("$$", "$$"), ("$", "$"), ("\\(", "\\)"), ("\\[", "\\]")):
        if latex.startswith(open_) and latex.endswith(close) and len(latex) > len(open_ + close):
            latex = latex[len(open_) : -len(close)].strip()
            break
    if not latex or len(latex) > MAX_BOARD_LATEX or "$" in latex:
        return None
    depth = 0
    for i, ch in enumerate(latex):
        if ch in "{}" and i > 0 and latex[i - 1] == "\\":
            continue  # escaped brace: \{ or \}
        depth += 1 if ch == "{" else -1 if ch == "}" else 0
        if depth < 0:
            return None
    return latex if depth == 0 else None


def build_actions(board: Any) -> list[dict[str, Any]]:
    if not isinstance(board, list):
        return []
    actions: list[dict[str, Any]] = []
    ref_to_id: dict[str, str] = {}
    on_board: set[str] = set()  # action IDs currently visible (cleared by "clear")

    for item in board:
        if len(actions) >= MAX_BOARD_ACTIONS:
            break
        if not isinstance(item, dict):
            continue
        kind = item.get("kind")
        action_id = f"wb_{len(actions) + 1:03d}"
        candidate: dict[str, Any] | None = None

        if kind == "math":
            latex = _clean_latex(str(item.get("latex") or ""))
            if latex:
                label = str(item.get("label") or "").strip()[:40] or None
                candidate = {
                    "type": "write_math",
                    "action_id": action_id,
                    "latex": latex,
                    "label": label,
                }
        elif kind == "text":
            text = str(item.get("text") or "").strip()
            if text and len(text) <= MAX_BOARD_TEXT:
                candidate = {"type": "write_text", "action_id": action_id, "text": text}
        elif kind == "highlight":
            target = ref_to_id.get(str(item.get("target_ref") or ""))
            color = item.get("color")
            if target in on_board:
                note = str(item.get("note") or "").strip()[:120] or None
                candidate = {
                    "type": "highlight",
                    "action_id": action_id,
                    "target_action_id": target,
                    "color": color if color in HIGHLIGHT_COLORS else "yellow",
                    "note": note,
                }
        elif kind == "clear":
            candidate = {"type": "clear", "action_id": action_id}

        if candidate is None:
            continue
        try:
            validated = _ACTION.validate_python(candidate)
        except ValidationError:
            continue
        actions.append(validated.model_dump(mode="json"))

        if kind == "clear":
            on_board.clear()
        elif kind in ("math", "text"):
            on_board.add(action_id)
            ref = str(item.get("ref") or "").strip()
            if ref and ref not in ref_to_id:
                ref_to_id[ref] = action_id
    return actions


# --- Parsing -----------------------------------------------------------------------------


def _recover_partial(raw: str) -> dict[str, Any] | None:
    """Best-effort read of truncated JSON (e.g. a reply cut off at the token limit)."""
    try:
        import jiter  # installed with the anthropic SDK

        value = jiter.from_json(raw.encode(), partial_mode="trailing-strings")
    except Exception:
        return None
    return value if isinstance(value, dict) else None


def parse_reply(raw: str) -> InstructorReply:
    raw = (raw or "").strip()
    if not raw:
        raise UnusableReplyError("empty reply")

    data: dict[str, Any] | None = None
    fallback = False
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        pass
    else:
        if not isinstance(parsed, dict):
            raise UnusableReplyError("reply JSON is not an object")
        data = parsed

    if data is None:
        fallback = True
        if raw.startswith("{"):
            data = _recover_partial(raw)
            if data is None:
                raise UnusableReplyError("reply was not valid JSON")
            data = {"text": data.get("text"), "speech_text": "", "board": []}
        else:
            # Plain prose instead of JSON: keep the explanation, never invent board actions.
            data = {"text": raw, "speech_text": "", "board": []}

    text = data.get("text")
    if not isinstance(text, str) or not text.strip():
        raise UnusableReplyError("reply has no explanation text")
    text = text.strip()

    speech = data.get("speech_text")
    speech = (
        speech.strip() if isinstance(speech, str) and _is_plain_speech(speech) else to_speech(text)
    )

    actions = [] if fallback else build_actions(data.get("board"))
    if fallback:
        logger.warning("Instructor reply used the text-only fallback.")
    return InstructorReply(
        text=text, speech_text=speech, whiteboard_actions=actions, used_fallback=fallback
    )

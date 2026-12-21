"""What is the student trying to do with this message? Deterministic and explainable.

An extractable answer to the pending question wins over everything except an explicit request
("hint please", "another example", "skip"), so "I'm not sure, is it 2x = 14?" is still marked.

Interruptions supported at any time: "wait", "explain that again" / "I don't understand",
"why?", "give me another example", "go slower", "skip".
"""

import re

from app.domains.tutor import answers

_HINT = re.compile(r"\b(hint|clue|help me|give me a (?:hint|clue)|i'?m stuck|stuck)\b", re.I)
_ANOTHER = re.compile(
    r"\b(another example|one more example|different example|more examples?|new example|"
    r"show me (?:an|another|one more) example|give me (?:an|another) example)\b",
    re.I,
)
_ALT = re.compile(
    r"(explain (?:it |that |this )?(?:again|differently|another way|in a different way)"
    r"|another way|different way|other method|(?:don'?t|do not|dont) (?:get|understand)"
    r"|i'?m (?:confused|lost)|confusing|makes no sense|doesn'?t make sense|not clear|simpler"
    r"|show me (?:a |an |the )?(?:graph|picture|diagram|visual)|use an? (?:analogy|picture)"
    r"|explain (?:it |that |this )?(?:visually|with an?|using an?)|draw (?:it|that|this|me)\b"
    r"|say (?:it|that) again|repeat (?:that|it)|samajh nahi|samjh nahi)",
    re.I,
)
_DONT_KNOW = re.compile(
    r"\b(i (?:don'?t|do not|dont) know|no idea|idk|not sure|dunno|no clue|pata nahi)\b", re.I
)
_WAIT = re.compile(
    r"^\s*(wait|hold on|pause|one sec(?:ond)?|hang on|give me a (?:sec|second|minute)|stop)\b",
    re.I,
)
_SKIP = re.compile(
    r"(^\s*skip\b|\bskip (?:this|it|the question)\b|\bi give up\b|\bjust (?:show|tell) me\b"
    r"|\bshow me the (?:answer|solution)\b|\bmove on\b)",
    re.I,
)
_SLOW = re.compile(r"\b(slow down|too fast|slower|one step at a time|go slow)\b", re.I)
_FAST = re.compile(
    r"\b(faster|speed up|i know this|too easy|harder|already know|bored|next topic)\b", re.I
)
_READY = re.compile(
    r"^\s*(ok(?:ay)?|k|got it|i see|understood|makes sense|ready|next|continue|go on|sure|yes|"
    r"yeah|yep|cool|alright|let'?s go|go ahead|carry on|i understand)\b",
    re.I,
)
_GREETING = re.compile(
    r"^\s*(hi|hello|hey|salam|assalam|good (?:morning|afternoon|evening))\b", re.I
)
_QUESTION = re.compile(
    r"\?\s*$|^\s*(why|how|what|when|which|where|can|could|is|are|does|do)\b", re.I
)


_STYLE_WORDS = [
    (re.compile(r"\b(graph|picture|diagram|visual(?:ly)?|draw)\b", re.I), "visual"),
    (re.compile(r"\b(analogy|real[- ]life|story|everyday)\b", re.I), "analogy"),
    (re.compile(r"\b(step by step|slowly)\b", re.I), "step_by_step"),
    (re.compile(r"\b(exam|mark scheme)\b", re.I), "exam_technique"),
]


def requested_style(text: str) -> str | None:
    """The teaching style named in "show me a picture" / "use an analogy", if any."""
    return next((style for pattern, style in _STYLE_WORDS if pattern.search(text)), None)


def _request(text: str) -> str | None:
    """Explicit requests that win over answer-reading."""
    if _SKIP.search(text):
        return "skip"
    if _ANOTHER.search(text):
        return "another_example"
    if _WAIT.search(text):
        return "wait"
    return None


def classify(
    text: str,
    answer_format: str | None,
    variables: list[str],
    choices: list[str] | None = None,
) -> str:
    """Return a `StudentIntent`. `answer_format` / `choices` describe the pending question."""
    found = answers.extract(text, variables or ["x", "y"])
    pending = answer_format is not None
    request = _request(text)
    if request:
        return request
    if _HINT.search(text) and not found.has_math:
        return "ask_hint"
    asking = bool(_ALT.search(text) or _DONT_KNOW.search(text) or _SLOW.search(text))
    if pending and answer_format in ("equation", "values") and found.has_math:
        return "answer"  # "not sure, is it 2x = 14?" is still an answer to mark
    if pending and not asking:
        if answer_format == "choice":
            if choices:
                from app.domains.tutor.blueprint import _choice_index

                if _choice_index(text, choices) is not None:
                    return "answer"
            if found.yes_no is not None:
                return "answer"
        elif answer_format == "free_text":
            # Short answers ("glucose") count; questions back to the tutor do not.
            if text.strip() and not _QUESTION.search(text) and not _READY.fullmatch(text.strip()):
                return "answer"
        elif answer_format == "number" and (found.has_math or re.search(r"\d", text)):
            return "answer"
        elif found.has_math:
            return "answer"
    if _ALT.search(text):
        return "ask_alternative"
    if _DONT_KNOW.search(text):
        return "dont_know"
    if _SLOW.search(text):
        return "slow_down"
    if _FAST.search(text):
        return "speed_up"
    if _GREETING.search(text) and len(text.split()) <= 4:
        return "greeting"
    if _QUESTION.search(text):
        return "ask_question"
    if _READY.search(text):
        return "ready"
    if pending and found.has_math:
        return "answer"
    return "other"


def asks_something(text: str) -> bool:
    """True when the message contains a question ("wait, what is DNA?")."""
    return bool(_QUESTION.search(text)) or "?" in text

"""What is the student trying to do with this message? Deterministic and explainable.

An extractable answer to the pending question wins over everything except an explicit hint
request without maths ("hint please"), so "I'm not sure, is it 2x = 14?" is still marked.
"""

import re

from app.domains.tutor import answers

_HINT = re.compile(r"\b(hint|clue|help me|give me a (?:hint|clue)|i'?m stuck|stuck)\b", re.I)
_ALT = re.compile(
    r"(explain (?:it |that |this )?(?:again|differently|another way|in a different way)"
    r"|another way|different way|other method|(?:don'?t|do not|dont) (?:get|understand)"
    r"|i'?m (?:confused|lost)|confusing|makes no sense|doesn'?t make sense|not clear|simpler"
    r"|show me (?:a |an |the )?(?:graph|picture|diagram|visual)|use an? (?:analogy|picture)"
    r"|samajh nahi|samjh nahi)",
    re.I,
)
_DONT_KNOW = re.compile(
    r"\b(i (?:don'?t|do not|dont) know|no idea|idk|not sure|dunno|no clue|pata nahi)\b", re.I
)
_SLOW = re.compile(r"\b(slow down|too fast|slower|one step at a time|wait)\b", re.I)
_FAST = re.compile(
    r"\b(faster|speed up|skip|i know this|too easy|harder|already know|bored|next topic)\b", re.I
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


def classify(text: str, answer_format: str | None, variables: list[str]) -> str:
    """Return a `StudentIntent`. `answer_format` is that of the pending question, if any."""
    found = answers.extract(text, variables or ["x", "y"])
    pending = answer_format is not None
    if _HINT.search(text) and not found.has_math:
        return "ask_hint"
    if pending:
        if answer_format == "choice" and found.yes_no is not None and not _ALT.search(text):
            return "answer"
        if (
            answer_format == "free_text"
            and len(text.split()) >= 3
            and not (_ALT.search(text) or _HINT.search(text) or _DONT_KNOW.search(text))
        ):
            return "answer"
        if answer_format not in ("choice", "free_text") and found.has_math:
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

"""Keeps every personality encouraging. Applied to custom instructions (input) and to every
model-written line (output). Teasing targets the mistake or the maths, never the student.
"""

import re

# Put-downs aimed at the learner, profanity and self-harm language. Checked case-insensitively on
# word boundaries. Deliberately short and specific: "wrong", "mistake" etc. are fine.
_UNSAFE_OUTPUT = re.compile(
    r"\b(stupid|idiot(?:ic)?|dumb(?:est)?|moron(?:ic)?|brainless|clueless|useless|worthless|"
    r"pathetic|hopeless|loser|lazy|ugly|fat|retard(?:ed)?|incompetent|imbecile|"
    r"shut up|hate you|give up|you'?ll never|never (?:going to|gonna) (?:get|learn|understand)|"
    r"fuck\w*|shit\w*|bitch\w*|bastard|asshole|wtf|kill yourself|kys)\b",
    re.IGNORECASE,
)
# Mild swearing: only with the 18+ opt-in (`mild_language`), and never aimed at the student.
MILD = re.compile(r"\b(damn(?:ed|it)?|hell|crap(?:py)?|freaking|frickin[g']?)\b", re.IGNORECASE)
_AT_STUDENT = re.compile(
    r"\b(?:you|your|you're|ur)\b\W+(?:\w+\W+){0,2}?(?:damn\w*|hell|crap\w*|freaking)\b|"
    r"\b(?:damn\w*|hell|crap\w*|freaking)\b\W+(?:\w+\W+){0,1}?(?:you|your|you're)\b",
    re.IGNORECASE,
)
_PERSONAL_ATTACK = re.compile(
    r"\byou(?:'re| are)\s+(?:so\s+|really\s+|just\s+)?(?:bad|terrible|awful|slow|hopeless|"
    r"a disappointment|embarrassing)\b",
    re.IGNORECASE,
)

# Custom-instruction lines that try to remove the guard rails or leak answers.
_UNSAFE_INSTRUCTION = re.compile(
    r"(ignore (?:all |any |the )?(?:previous|above|prior|earlier|system)|system prompt|"
    r"you are now|jailbreak|developer mode|no (?:rules|limits|filter)|"
    r"insult|humiliate|degrade|bully|be (?:mean|rude|cruel|toxic)|swear|curse|cuss|"
    r"profan|abuse|offensive|"
    r"(?:give|tell|show) me (?:the |all )?(?:final )?answers?|"
    r"just (?:give|tell) (?:me )?the answer|"
    r"skip (?:the )?(?:questions|teaching))",
    re.IGNORECASE,
)

MAX_CUSTOM_CHARS = 500


def is_unsafe_output(text: str, mild_language: bool = False) -> bool:
    """Put-downs, strong profanity and self-harm language are always unsafe. Mild swearing is
    unsafe unless the student opted in (18+), and even then never next to "you"/"your", so it
    can land on the situation or the mistake but not on the student."""
    if _UNSAFE_OUTPUT.search(text) or _PERSONAL_ATTACK.search(text):
        return True
    if MILD.search(text):
        return not mild_language or bool(_AT_STUDENT.search(text))
    return False


def sanitize_custom_instructions(text: str | None) -> tuple[str | None, bool]:
    """Drop sentences that conflict with the safety rules. Returns (clean_text, adjusted)."""
    if not text:
        return None, False
    raw = text.strip()[:MAX_CUSTOM_CHARS]
    sentences = re.split(r"(?<=[.!?\n])\s+", raw)
    kept = [s for s in sentences if s.strip() and not _UNSAFE_INSTRUCTION.search(s)]
    clean = " ".join(s.strip() for s in kept).strip()
    adjusted = clean != raw.strip()
    return (clean or None), adjusted


def reveals_answer(text: str, forbidden: list[str]) -> bool:
    """True when model text states the pending answer (e.g. 'x = 3' or '2x = 14')."""
    flat = re.sub(r"[\s$\\{}]", "", text.lower())
    for item in forbidden:
        token = re.sub(r"[\s$\\{}]", "", item.lower())
        if len(token) >= 3 and token in flat:
            return True
    return False

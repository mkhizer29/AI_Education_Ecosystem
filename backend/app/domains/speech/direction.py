"""How a line should be performed, independent of the voice engine that performs it.

The tutor's words never change here. `direct()` reads a line together with the personality, the
lesson's tone for that beat and the personality's intensity, and returns a list of `Cue`s: one
per sentence, each with an emotion, how strongly to play it, a pace, a pause before it and,
rarely, a non-verbal sound (a laugh, a gasp). Each engine then maps cues onto what it can really
do (see the providers):

* Orpheus (Groq): inline `[direction]` words the model performs, never read aloud.
* Gemini TTS: a natural-language style for the line plus `<laugh>`-type tags.
* Kokoro: no emotion control, so pace and real pauses between sentences.
* The browser's voice: pitch, rate and volume per sentence (frontend).

Unknown emotions are never sent to an engine: each provider only uses entries of its own map.
"""

import re
from dataclasses import dataclass, replace

EMOTIONS = (
    "neutral", "warm", "excited", "curious", "conspiratorial", "dramatic", "disbelief",
    "sarcastic", "gentle", "confident", "energetic", "celebrating", "cheeky",
)  # fmt: skip
SOUNDS = ("laugh", "chuckle", "gasp", "sigh")


@dataclass(frozen=True)
class Cue:
    text: str
    emotion: str = "neutral"
    intensity: float = 0.5  # 0 (barely) - 1 (fully acted)
    pace: float = 1.0  # multiplier on the voice's normal speed
    pause_before_ms: int = 0
    sound: str | None = None  # a non-verbal reaction before the words


# The personality's resting delivery, and how each lesson tone colours it.
_BASE = {
    "supportive_friend": "warm",
    "playful_savage": "cheeky",
    "juicy_gossip": "excited",  # an animated friend spilling the tea
    "professional_teacher": "confident",
    "exam_focused": "energetic",
}
_TONE = {
    "celebrating": "celebrating",
    "encouraging": "gentle",
    "curious": "curious",
    "serious": "confident",
}
_SARCASM = re.compile(
    r"\b(you'?re welcome|bold (choice|move)|wow|sure,|obviously|no pressure|a little pressure|"
    r"order is restored|genius|big talk|groundbreaking)\b",
    re.I,
)
_PACE = {
    "excited": 1.08, "celebrating": 1.1, "energetic": 1.07, "disbelief": 1.05,
    "conspiratorial": 0.94, "cheeky": 1.05, "dramatic": 0.9, "gentle": 0.95, "warm": 0.98,
}  # fmt: skip

_SENTENCE = re.compile(r"(?<=[.!?…])\s+(?=\S)")
_SECRET = re.compile(
    r"^(girl|okay,? (come closer|listen)|psst|between (us|you and me)|you didn'?t get this|"
    r"now listen|so,? (here'?s|there'?s) )",
    re.I,
)
_SUSPENSE = re.compile(
    r"\b(plot twist|guess (who|what)|here'?s where it gets|wait for it|but here'?s the thing|"
    r"you'?d think)\b|\.\.\.|…",
    re.I,
)
_DISBELIEF = re.compile(r"\?!|!\?|^(excuse me|what|wait,? what|hold on|um+,? excuse)\b", re.I)
_CELEBRATE = re.compile(
    r"\b(nailed it|yes!|look at you|you got it|that'?s it|brilliant|correct)\b", re.I
)
_GENTLE = re.compile(
    r"\b(not quite|that'?s (okay|fine|alright)|no worries|mistakes? (is|are|happen)|"
    r"one bit at a time|we'?ll fix)\b",
    re.I,
)
_CAPS = re.compile(r"\b[A-Z]{3,}\b")
_INITIALISMS = {"DNA", "RNA", "ATP", "IGCSE", "GCSE", "USA", "CEO", "VIP"}
_DRAMA_WORDS = re.compile(r"\b(drama|scandal|wild|unreal|the audacity|i know)\b", re.I)


def _shouted(sentence: str) -> bool:
    return any(w not in _INITIALISMS for w in _CAPS.findall(sentence))


def direct(text: str, personality: str, tone: str = "neutral", intensity: int = 2) -> list[Cue]:
    """Cues for one line, sentence by sentence. The sentences joined back are the line."""
    sentences = [s for s in _SENTENCE.split(text.strip()) if s] or [text.strip()]
    base = _BASE.get(personality, "neutral")
    # A playful beat is acted through its reactions (EXCUSE ME?!, WAIT); the explanation in it
    # keeps the personality's own delivery, so the facts are always said clearly.
    line = base if tone == "playful" else _TONE.get(tone, base)
    strength = {1: 0.3, 2: 0.6, 3: 0.9}.get(intensity, 0.6)
    cues: list[Cue] = []
    suspense_next = False
    for s in sentences:
        emotion, power, sound, pause = line, strength, None, 0
        if suspense_next:
            pause, suspense_next = 350 if intensity >= 2 else 150, False
        if _DISBELIEF.search(s) and personality in ("playful_savage", "juicy_gossip"):
            emotion = "disbelief" if personality == "playful_savage" else "excited"
            power = min(1.0, strength + 0.3)
            if intensity >= 3 and not any(c.sound for c in cues):
                sound = "gasp"
        elif _CELEBRATE.search(s) or (tone == "celebrating" and "!" in s):
            emotion, power = "celebrating", min(1.0, strength + 0.2)
        elif _GENTLE.search(s):
            emotion = "gentle"
        elif personality == "playful_savage" and _SARCASM.search(s):
            emotion = "sarcastic"
        elif personality == "juicy_gossip" and _SECRET.search(s):
            emotion = "conspiratorial"
        elif _SUSPENSE.search(s) and personality in ("juicy_gossip", "playful_savage"):
            emotion, suspense_next = "dramatic", True
        elif s.rstrip().endswith("?"):
            emotion = (
                "curious"
                if line in ("neutral", "warm", "confident", "energetic", "cheeky")
                else line
            )
        if s.rstrip().endswith(("...", "…")):
            suspense_next = True  # "Girl..." -> a beat of silence before the reveal
        if _shouted(s) or s.rstrip().endswith("!"):
            power = min(1.0, power + 0.2)
            if (
                emotion in ("neutral", "confident", "warm", "conspiratorial", "cheeky")
                and personality != "professional_teacher"
            ):
                emotion = "excited"
        if (
            intensity >= 2
            and personality == "juicy_gossip"
            and _DRAMA_WORDS.search(s)
            and not any(c.sound == "laugh" for c in cues)
        ):
            sound = sound or "laugh"
        if intensity >= 3 and personality == "playful_savage" and emotion == "sarcastic":
            sound = sound or ("chuckle" if not any(c.sound for c in cues) else None)
        if intensity <= 1:
            sound = None  # subtle: no acted noises
        pace = 1.0 + (_PACE.get(emotion, 1.0) - 1.0) * (0.5 + power / 2)
        cues.append(Cue(s, emotion, round(power, 2), round(pace, 3), pause, sound))
    if cues and cues[0].pause_before_ms:
        cues[0] = replace(cues[0], pause_before_ms=0)
    return cues


def plain(cues: list[Cue]) -> str:
    """The words only, exactly as written."""
    return " ".join(c.text for c in cues)

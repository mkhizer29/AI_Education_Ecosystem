"""Who speaks and how, for each personality. Provider-neutral; providers map voices to their own.

Voices were chosen by measurement on the same line (docs/speech.md): five different speakers, with
the widest pitch range for Playful Savage and the calmest voice for Professional Teacher. No two
share gender, accent and style: the three women differ in accent (American / British) or in
character (warm full voice vs. soft, close-up "come here, listen" voice for Juicy tea), because
af_heart, af_sarah and bf_emma measured within 20 Hz of each other and sounded alike. `rate` is
a multiplier on the voice's natural speed; `tone` nudges it (excited faster, serious slower).
Kokoro has no emotion control, so expression comes from the voice, the speed, the punctuation
(`express`) and the pauses the lesson puts between beats.
"""

import re
from dataclasses import dataclass, field


@dataclass(frozen=True)
class SpeechProfile:
    voice_id: str
    rate: float
    tone_rate: dict[str, float] = field(default_factory=dict)
    exaggeration: float = 0.5  # only used by providers with an emotion control (Chatterbox)


PROFILES: dict[str, SpeechProfile] = {
    "supportive_friend": SpeechProfile(
        "af_heart", 0.97, {"celebrating": 0.06, "encouraging": -0.03}, 0.5
    ),
    "playful_savage": SpeechProfile(
        "am_fenrir", 1.08, {"celebrating": 0.08, "playful": 0.03, "curious": -0.04}, 0.8
    ),
    "juicy_gossip": SpeechProfile(
        "af_nicole", 1.05, {"playful": 0.04, "curious": -0.09, "celebrating": 0.08}, 0.85
    ),
    "professional_teacher": SpeechProfile("bf_emma", 0.94, {"serious": -0.03}, 0.3),
    "exam_focused": SpeechProfile("bm_george", 1.04, {"serious": 0.02, "celebrating": 0.04}, 0.35),
}


def profile(personality: str) -> SpeechProfile:
    return PROFILES.get(personality) or PROFILES["supportive_friend"]


def speed(personality: str, tone: str, rate: float | None) -> float:
    p = profile(personality)
    value = (p.rate + p.tone_rate.get(tone, 0.0)) * (rate or 1.0)
    return round(min(1.6, max(0.6, value)), 3)


_INITIALISMS = {"DNA", "RNA", "ATP", "IGCSE", "GCSE", "UK", "USA", "CEO", "TV", "VIP"}


def express(text: str, personality: str, tone: str) -> str:
    """Shape punctuation so the voice performs the line: shouted capitals become words, dashes
    become breaths, celebrations end high."""
    out = re.sub(r"\s*[–—]\s*", ", ", text.replace("…", "..."))
    out = re.sub(r"\b[A-Z]{2,}\b", lambda m: m[0] if m[0] in _INITIALISMS else m[0].lower(), out)
    out = re.sub(r"(^|[.!?]\s+)([a-z])", lambda m: m[1] + m[2].upper(), out)
    if tone == "celebrating" or (personality == "playful_savage" and tone == "playful"):
        out = re.sub(r"^([^.!?]{3,60})\.(?=\s|$)", r"\1!", out, count=1)
    return re.sub(r"\s{2,}", " ", out).strip()

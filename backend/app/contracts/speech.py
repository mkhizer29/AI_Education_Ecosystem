"""Tutor speech contracts. Optional: without a provider the classroom uses the browser's voices.

Owner: Aiman (student instructor, FYP-26). Consumer: the student classroom.
"""

from typing import Literal

from pydantic import Field

from app.contracts.common import ContractModel
from app.contracts.tutor import PersonalityId, Tone

SpeechLanguage = Literal["en"]
"""English first. Add "ur" here (and voices that speak it) for Urdu or mixed teaching."""


class SpeechVoice(ContractModel):
    voice_id: str = Field(max_length=60)
    name: str
    description: str
    language: SpeechLanguage = Field(default_factory=lambda: "en")


class SpeechDefault(ContractModel):
    """How a personality sounds unless the student picks another voice or speed."""

    personality: PersonalityId
    voice_id: str
    rate: float = Field(ge=0.5, le=1.6)


class SpeechCatalog(ContractModel):
    available: bool = Field(description="False: use the browser's voices.")
    provider: str | None = None
    reason: str | None = Field(default=None, description="Why it isn't available, for the UI.")
    voices: list[SpeechVoice] = Field(default_factory=list)
    defaults: list[SpeechDefault] = Field(default_factory=list)
    loaded: bool = Field(
        default_factory=lambda: False,
        description="The voice model is in memory (the first line after a cold start is slower).",
    )
    expressive: "SpeechCatalog | None" = Field(
        default=None,
        description="The expressive (acted) cloud voice, when one is set up (Expressive mode).",
    )
    realtime_factor: float | None = Field(
        default=None,
        description="Measured seconds of work per second of speech on this computer right now. "
        "Above 1 the natural voice can't keep up with a lesson (e.g. a laptop on battery), so "
        "the classroom uses the browser's voice instead. Null until measured.",
    )


class SpeechRequest(ContractModel):
    text: str = Field(min_length=1, max_length=600, description="Plain words, no LaTeX.")
    personality: PersonalityId = Field(default_factory=lambda: "supportive_friend")
    tone: Tone = Field(default_factory=lambda: "neutral")
    voice_id: str | None = Field(
        default=None, max_length=60, description="Null = the personality's own voice."
    )
    rate: float | None = Field(
        default=None, ge=0.6, le=1.5, description="Speed multiplier on top of the personality's."
    )
    language: SpeechLanguage = Field(default_factory=lambda: "en")
    engine: Literal["natural", "expressive"] = Field(
        default_factory=lambda: "natural",
        description="natural: the local voice (Kokoro). expressive: the acted cloud voice.",
    )
    intensity: int | None = Field(
        default=None, ge=1, le=3, description="The personality's intensity: how much to act."
    )
    priority: Literal["now", "ahead"] = Field(
        default_factory=lambda: "now",
        description="now: the line about to be said (waits briefly for the voice). ahead: a "
        "speculative prefetch, refused at once with 503 'speech_busy' while the voice is working, "
        "so background work never queues up.",
    )

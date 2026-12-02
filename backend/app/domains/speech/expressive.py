"""Expressive cloud voices: speech engines that can *act* a line, not just read it.

Both take the provider-neutral `Cue`s from `direction.py` and translate them into what that
engine really understands; anything else is dropped, never read aloud.

* `OrpheusProvider` (Groq, `canopylabs/orpheus-v1-english`): inline `[direction]` words, e.g.
  `[whisper]`, `[excited]`, `[dramatic gasp]`. 200 characters per request, WAV out. Uses the
  project's Groq key. The organisation's admin must accept the model's terms in the Groq console
  once. Free-plan limits are small (about 10 requests a minute, 100 a day), so this is metered.
* `GeminiProvider` (Google, Gemini Flash TTS): a natural-language style for the line and
  `<laugh>`-type tags inside it. Needs `GEMINI_API_KEY`.

Long lines are split at sentence boundaries; real silence is inserted where a cue asks for a
pause, so suspense works the same on every engine.
"""

import base64
import json
import logging
import re
import threading
import time
from collections import deque
from typing import Any

from app.contracts.speech import SpeechVoice
from app.domains.speech.audio import join_wavs, pcm_to_wav
from app.domains.speech.direction import Cue
from app.domains.speech.providers import SpeechUnavailableError

logger = logging.getLogger("app.speech")


class _Pacer:
    """Stay inside a free plan's requests-per-minute: refuse (don't queue) when it is used up."""

    def __init__(self, per_minute: int) -> None:
        self.per_minute = per_minute
        self._times: deque[float] = deque()
        self._lock = threading.Lock()

    def take(self) -> None:
        with self._lock:
            now = time.monotonic()
            while self._times and now - self._times[0] > 60:
                self._times.popleft()
            if len(self._times) >= self.per_minute:
                raise SpeechUnavailableError(
                    "The expressive voice's free limit for this minute is used up."
                )
            self._times.append(now)


def _clean(text: str) -> str:
    """The tutor's own words never carry engine syntax."""
    return re.sub(r"\s{2,}", " ", re.sub(r"[\[\]<>]", "", text)).strip()


def _chunks(units: list[tuple[str, int]], limit: int) -> list[tuple[str, int]]:
    """Group (text, pause_before_ms) units into requests of at most `limit` characters; a pause
    always starts a new request so real silence can go before it."""
    out: list[tuple[str, int]] = []
    for text, pause in units:
        if out and not pause and len(out[-1][0]) + 1 + len(text) <= limit:
            out[-1] = (f"{out[-1][0]} {text}", out[-1][1])
        else:
            while len(text) > limit:  # a very long sentence: cut at a comma or space
                cut = max(text.rfind(", ", 0, limit), text.rfind(" ", 0, limit))
                cut = cut if cut > 40 else limit
                out.append((text[:cut].strip(), pause))
                text, pause = text[cut:].strip(" ,"), 0
            out.append((text, pause))
    return out


# --- Groq Orpheus --------------------------------------------------------------------------------
ORPHEUS_MODEL = "canopylabs/orpheus-v1-english"
ORPHEUS_LIMIT = 200
ORPHEUS_VOICES: dict[str, tuple[str, str]] = {
    "autumn": ("Autumn", "Warm woman (Orpheus)"),
    "diana": ("Diana", "Clear, composed woman (Orpheus)"),
    "hannah": ("Hannah", "Bright, lively woman (Orpheus)"),
    "austin": ("Austin", "Easy-going man (Orpheus)"),
    "daniel": ("Daniel", "Steady man (Orpheus)"),
    "troy": ("Troy", "Big, expressive man (Orpheus)"),
}
ORPHEUS_DEFAULTS = {
    "supportive_friend": "autumn",
    "playful_savage": "troy",
    "juicy_gossip": "hannah",
    "professional_teacher": "diana",
    "exam_focused": "daniel",
}
# Emotion -> Orpheus direction (only words its documentation shows it performs).
ORPHEUS_DIRECTION = {
    "warm": "warm",
    "excited": "excited",
    "conspiratorial": "whisper",
    "dramatic": "building suspense",
    "disbelief": "dramatic",
    "sarcastic": "sarcastic",
    "gentle": "warm",
    "confident": "confidently",
    "energetic": "excited",
    "celebrating": "cheerful",
    "curious": "friendly",
    "cheeky": "casual",
}
ORPHEUS_SOUND = {"laugh": "giggling", "chuckle": "chuckle", "gasp": "dramatic gasp", "sigh": "sigh"}


def orpheus_script(cues: list[Cue]) -> list[tuple[str, int]]:
    """Cues -> (text with [directions], pause before) units. A direction is written only when
    the delivery changes, and only for clearly acted lines, so plain teaching sounds natural."""
    units: list[tuple[str, int]] = []
    last = None
    for c in cues:
        tags = []
        if c.sound and c.sound in ORPHEUS_SOUND:
            tags.append(ORPHEUS_SOUND[c.sound])
        direction = ORPHEUS_DIRECTION.get(c.emotion) if c.intensity >= 0.45 else None
        if direction and direction != last:
            tags.append(direction)
            last = direction
        prefix = "".join(f"[{t}] " for t in tags)
        units.append((prefix + _clean(c.text), c.pause_before_ms))
    return units


class OrpheusProvider:
    name = "orpheus"
    expressive = True

    def __init__(self, api_key: str, model: str = "", client: Any = None, per_minute: int = 10):
        import httpx

        self._httpx = httpx
        self._key = api_key
        self.model = model or ORPHEUS_MODEL
        self._client = client or httpx.Client(timeout=30)
        self._pacer = _Pacer(per_minute)
        self._blocked: str | None = None  # e.g. terms not accepted yet: no point trying again

    def check(self) -> str | None:
        if not self._key:
            return "Set LLM_API_KEY (Groq) to use the Orpheus voice."
        return self._blocked

    def voices(self) -> list[SpeechVoice]:
        return [
            SpeechVoice(voice_id=v, name=n, description=d) for v, (n, d) in ORPHEUS_VOICES.items()
        ]

    def default_voice(self, personality: str) -> str:
        return ORPHEUS_DEFAULTS.get(personality, "autumn")

    def _say(self, text: str, voice: str) -> bytes:
        self._pacer.take()
        try:
            r = self._client.post(
                "https://api.groq.com/openai/v1/audio/speech",
                headers={
                    "Authorization": f"Bearer {self._key}",
                    "User-Agent": "ai-learn-tutor/1.0",
                },
                json={"model": self.model, "input": text, "voice": voice, "response_format": "wav"},
            )
        except self._httpx.HTTPError as exc:
            raise SpeechUnavailableError("Couldn't reach the expressive voice (Groq).") from exc
        if r.status_code == 429:
            raise SpeechUnavailableError("The expressive voice's free limit is used up for now.")
        if r.status_code >= 400 or not r.content.startswith(b"RIFF"):
            detail = ""
            try:
                detail = r.json().get("error", {}).get("code", "")
            except (ValueError, AttributeError):
                pass
            if detail == "model_terms_required":
                self._blocked = (
                    "Accept the Orpheus model's terms in the Groq console to use this voice."
                )
                raise SpeechUnavailableError(self._blocked)
            raise SpeechUnavailableError("The expressive voice (Groq) returned an error.")
        return r.content

    def perform(self, cues: list[Cue], voice: str, speed: float) -> bytes:
        units = _chunks(orpheus_script(cues), ORPHEUS_LIMIT)
        return join_wavs([(self._say(text, voice), pause) for text, pause in units])

    def synthesize(self, text: str, voice_id: str, speed: float, exaggeration: float) -> bytes:
        return self.perform([Cue(text)], voice_id, speed)


# --- Gemini TTS ----------------------------------------------------------------------------------
GEMINI_MODEL = "gemini-2.5-flash-preview-tts"
GEMINI_VOICES: dict[str, tuple[str, str]] = {
    "Sulafat": ("Sulafat", "Warm (Gemini)"),
    "Leda": ("Leda", "Youthful (Gemini)"),
    "Puck": ("Puck", "Upbeat (Gemini)"),
    "Kore": ("Kore", "Firm (Gemini)"),
    "Alnilam": ("Alnilam", "Firm, clear (Gemini)"),
    "Zephyr": ("Zephyr", "Bright (Gemini)"),
    "Fenrir": ("Fenrir", "Excitable (Gemini)"),
    "Charon": ("Charon", "Informative (Gemini)"),
}
GEMINI_DEFAULTS = {
    "supportive_friend": "Sulafat",
    "playful_savage": "Puck",
    "juicy_gossip": "Leda",
    "professional_teacher": "Kore",
    "exam_focused": "Alnilam",
}
GEMINI_STYLE = {
    "warm": "warmly, like a close friend",
    "excited": "with real excitement",
    "conspiratorial": "in a hushed, conspiratorial gossiping voice",
    "dramatic": "with dramatic suspense, slowing down",
    "disbelief": "with playful, exaggerated disbelief",
    "sarcastic": "with dry, playful sarcasm",
    "gentle": "gently and reassuringly",
    "confident": "clearly and confidently, like an experienced teacher",
    "energetic": "with crisp, direct energy",
    "celebrating": "joyfully, celebrating",
    "curious": "with genuine curiosity",
    "cheeky": "with cheeky, playful confidence",
}
GEMINI_SOUND = {"laugh": "<laugh>", "chuckle": "<laugh>", "gasp": "<gasp>", "sigh": "<sigh>"}


def gemini_script(cues: list[Cue]) -> tuple[str, str]:
    """(transcript with <tags>, style). The style describes the delivery in order of the line."""
    parts, styles = [], []
    for c in cues:
        tag = GEMINI_SOUND.get(c.sound or "", "")
        pause = "<short pause> " if c.pause_before_ms >= 250 else ""
        parts.append(f"{pause}{tag + ' ' if tag else ''}{_clean(c.text)}")
        style = GEMINI_STYLE.get(c.emotion)
        if style and (not styles or styles[-1] != style):
            styles.append(style)
    style = "Read this " + ", then ".join(styles[:3]) + "." if styles else "Read this naturally."
    return " ".join(parts), style


class GeminiProvider:
    name = "gemini"
    expressive = True

    def __init__(self, api_key: str, model: str = "", client: Any = None, per_minute: int = 10):
        import httpx

        self._httpx = httpx
        self._key = api_key
        self.model = model or GEMINI_MODEL
        self._client = client or httpx.Client(timeout=45)
        self._pacer = _Pacer(per_minute)

    def check(self) -> str | None:
        return None if self._key else "Set GEMINI_API_KEY to use the Gemini voice."

    def voices(self) -> list[SpeechVoice]:
        return [
            SpeechVoice(voice_id=v, name=n, description=d) for v, (n, d) in GEMINI_VOICES.items()
        ]

    def default_voice(self, personality: str) -> str:
        return GEMINI_DEFAULTS.get(personality, "Sulafat")

    def perform(self, cues: list[Cue], voice: str, speed: float) -> bytes:
        transcript, style = gemini_script(cues)
        self._pacer.take()
        body = {
            "contents": [{"parts": [{"text": f"{style}\n\n{transcript}"}]}],
            "generationConfig": {
                "responseModalities": ["AUDIO"],
                "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice}}},
            },
        }
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/{self.model}:generateContent"
        )
        try:
            r = self._client.post(url, headers={"x-goog-api-key": self._key}, json=body)
        except self._httpx.HTTPError as exc:
            raise SpeechUnavailableError("Couldn't reach the expressive voice (Gemini).") from exc
        if r.status_code == 429:
            raise SpeechUnavailableError("The expressive voice's free limit is used up for now.")
        if r.status_code >= 400:
            raise SpeechUnavailableError("The expressive voice (Gemini) returned an error.")
        try:
            part = r.json()["candidates"][0]["content"]["parts"][0]["inlineData"]
            pcm = base64.b64decode(part["data"])
            rate = int(re.search(r"rate=(\d+)", part.get("mimeType", "")).group(1))  # type: ignore[union-attr]
        except (KeyError, IndexError, ValueError, AttributeError, json.JSONDecodeError) as exc:
            raise SpeechUnavailableError("The expressive voice (Gemini) sent no audio.") from exc
        return pcm_to_wav(pcm, rate)

    def synthesize(self, text: str, voice_id: str, speed: float, exaggeration: float) -> bytes:
        return self.perform([Cue(text)], voice_id, speed)

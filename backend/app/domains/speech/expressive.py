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
    """Stay inside a free plan's per-minute limits (requests and characters). A short wait is
    fine (narration is spoken in real time, so it rarely needs more); a long one is refused, never
    queued, so the lesson moves on."""

    MAX_WAIT_S = 2.5

    def __init__(self, per_minute: int, chars_per_minute: int = 0) -> None:
        self.per_minute = per_minute
        self.chars_per_minute = chars_per_minute
        self._sent: deque[tuple[float, int]] = deque()
        self._lock = threading.Lock()

    def take(self, chars: int = 0) -> None:
        with self._lock:
            now = time.monotonic()
            while self._sent and now - self._sent[0][0] > 60:
                self._sent.popleft()
            wait = 60 - (now - self._sent[0][0]) if len(self._sent) >= self.per_minute else 0.0
            used = sum(c for _, c in self._sent)
            if self.chars_per_minute and used + chars > self.chars_per_minute:
                freed, until = 0, 61.0
                for t, c in self._sent:  # how long until enough of this minute frees up
                    freed += c
                    if used - freed + chars <= self.chars_per_minute:
                        until = 60 - (now - t)
                        break
                wait = max(wait, until)
            if wait > self.MAX_WAIT_S:
                raise SpeechUnavailableError(
                    "The expressive voice's free limit for this minute is used up."
                )
            if wait > 0:
                time.sleep(wait)
                now = time.monotonic()
            self._sent.append((now, chars))


def _retry_after(response: Any) -> float | None:
    """Seconds Groq asks us to wait (header, or "Please try again in 1.5s" in the message)."""
    try:
        header = response.headers.get("retry-after")
        if header:
            return float(header)
    except (AttributeError, ValueError, TypeError):
        pass
    found = re.search(r"try again in ([\dhms.]+)", _error_text(response))  # e.g. 24m0s, 1.5s, 90ms
    if not found:
        return None
    scale = {"h": 3600.0, "m": 60.0, "s": 1.0, "ms": 0.001}
    parts = re.findall(r"([\d.]+)(ms|h|m|s)", found.group(1))
    return sum(float(n) * scale[unit] for n, unit in parts) if parts else None


def _error_text(response: Any) -> str:
    try:
        return str(response.json().get("error", {}).get("message", ""))[:300]
    except (ValueError, AttributeError, TypeError):
        return ""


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
    "conspiratorial": "dramatic",  # a gossip hook ("Girl..."), never a whisper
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

    def __init__(
        self,
        api_key: str,
        model: str = "",
        client: Any = None,
        per_minute: int = 10,
        chars_per_minute: int = 1150,  # Groq's free plan: 1,200 a minute (rate-limit headers)
    ):
        import httpx

        self._httpx = httpx
        self._key = api_key
        self.model = model or ORPHEUS_MODEL
        self._client = client or httpx.Client(timeout=30)
        self._pacer = _Pacer(per_minute, chars_per_minute)
        self._blocked: str | None = None  # e.g. terms not accepted yet: no point trying again
        self._resting_until = 0.0  # the free daily allowance is used up until then

    def check(self) -> str | None:
        if not self._key:
            return "Set LLM_API_KEY (Groq) to use the Orpheus voice."
        left = self._resting_until - time.monotonic()
        if left > 0:
            return (
                "The expressive voice's free daily allowance is used up "
                f"(back in about {max(1, round(left / 60))} min)."
            )
        return self._blocked

    def voices(self) -> list[SpeechVoice]:
        return [
            SpeechVoice(voice_id=v, name=n, description=d) for v, (n, d) in ORPHEUS_VOICES.items()
        ]

    def default_voice(self, personality: str) -> str:
        return ORPHEUS_DEFAULTS.get(personality, "autumn")

    def _post(self, text: str, voice: str) -> Any:
        try:
            return self._client.post(
                "https://api.groq.com/openai/v1/audio/speech",
                headers={
                    "Authorization": f"Bearer {self._key}",
                    "User-Agent": "ai-learn-tutor/1.0",
                },
                json={"model": self.model, "input": text, "voice": voice, "response_format": "wav"},
            )
        except self._httpx.HTTPError as exc:
            raise SpeechUnavailableError("Couldn't reach the expressive voice (Groq).") from exc

    def _say(self, text: str, voice: str) -> bytes:
        self._pacer.take(len(text))
        r = self._post(text, voice)
        if r.status_code == 429:
            # Groq says how long to wait: a short wait is worth it, a long one isn't.
            wait = _retry_after(r)
            logger.info("Orpheus rate limit (retry after %s s)", wait)
            if wait is not None and wait <= 3:
                time.sleep(wait)
                r = self._post(text, voice)
            elif wait is not None and wait > 60:
                # The free daily allowance (3,600 characters) is used up: don't keep asking, and
                # let the catalog say so, so new lessons start with another voice straight away.
                self._resting_until = time.monotonic() + wait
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
    "conspiratorial": "like an animated friend about to spill juicy gossip",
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


def _has_audio(response: Any) -> bool:
    try:
        return bool(response.json()["candidates"][0]["content"]["parts"][0]["inlineData"]["data"])
    except (KeyError, IndexError, ValueError, TypeError):
        return False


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
        # It once added words of its own ("You'll nail it."): ask for exactly these words.
        prompt = f"{style} Say exactly these words and nothing else:\n\n{transcript}"
        body = {
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {
                "responseModalities": ["AUDIO"],
                "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice}}},
            },
        }
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/{self.model}:generateContent"
        )
        for attempt in range(2):  # it sometimes answers with no audio at all: one retry
            try:
                r = self._client.post(url, headers={"x-goog-api-key": self._key}, json=body)
            except self._httpx.HTTPError as exc:
                raise SpeechUnavailableError(
                    "Couldn't reach the expressive voice (Gemini)."
                ) from exc
            if r.status_code != 200 or attempt or _has_audio(r):
                break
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

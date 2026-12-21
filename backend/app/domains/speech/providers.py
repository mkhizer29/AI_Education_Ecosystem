"""Speech providers behind one interface. Nothing here is required: no provider, no problem.

* `kokoro`: Kokoro-82M on this computer's CPU (Apache-2.0 weights, free, offline). Needs the
  optional packages in `requirements-tts.txt` and the model files (`python -m
  app.scripts.download_voice_model`).
* `openai_compatible`: any local server with `POST /audio/speech` (e.g. a Chatterbox server on a
  machine with a GPU, or Kokoro-FastAPI). `TTS_BASE_URL`, optional `TTS_MODEL`, `TTS_VOICES`.

To add one: a class with `check()`, `voices()` and `synthesize()`, and a branch in `_cached`.
"""

import gc
import importlib.util
import io
import logging
import os
import threading
import time
import wave
from functools import lru_cache
from pathlib import Path
from typing import Any, Protocol

from app.contracts.speech import SpeechVoice
from app.core.config import BACKEND_DIR, Settings
from app.domains.speech.audio import join_wavs
from app.domains.speech.direction import Cue

logger = logging.getLogger("app.speech")

MODEL_DIR = BACKEND_DIR / "data" / "voices"
KOKORO_MODEL = "kokoro-v1.0.int8.onnx"
KOKORO_VOICES = "voices-v1.0.bin"


class SpeechUnavailableError(Exception):
    """The provider can't speak right now. The message is safe to show."""


class SpeechProvider(Protocol):
    name: str

    def check(self) -> str | None:
        """Why this provider can't speak, or None. Must be cheap."""
        ...

    def voices(self) -> list[SpeechVoice]: ...

    def synthesize(self, text: str, voice_id: str, speed: float, exaggeration: float) -> bytes:
        """A complete WAV file. Raises `SpeechUnavailableError`."""
        ...


def pcm16_wav(samples: Any, rate: int) -> bytes:
    """Float samples in [-1, 1] -> 16-bit mono WAV."""
    import numpy as np  # optional dependency, installed with the local voice

    data = (np.clip(np.asarray(samples), -1, 1) * 32767).astype("<i2").tobytes()
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(data)
    return buffer.getvalue()


# voice id -> (name, what it sounds like). A selection of Kokoro's English voices.
KOKORO_CAST: dict[str, tuple[str, str]] = {
    "af_heart": ("Heart", "Warm American woman"),
    "af_bella": ("Bella", "Bright American woman"),
    "af_sarah": ("Sarah", "Lively American woman"),
    "af_nicole": ("Nicole", "Soft, close-up American woman"),
    "af_aoede": ("Aoede", "Easy-going American woman"),
    "am_fenrir": ("Fenrir", "Big, dramatic American man"),
    "am_puck": ("Puck", "Cheeky American man"),
    "am_michael": ("Michael", "Relaxed American man"),
    "bf_emma": ("Emma", "Calm British woman"),
    "bm_george": ("George", "Measured British man"),
    "bm_fable": ("Fable", "Storytelling British man"),
}


def default_threads(cpus: int | None = None) -> int:
    """Threads for the voice model. More than 4 barely helps on a laptop (measured: synthesis is
    already about real time at 4) but keeps the whole machine busy, which is what made lessons lag.
    """
    return min(4, max(2, (cpus or os.cpu_count() or 4) // 4))


WARM_UP_LINE = "Today we'll look at the nucleus and the mitochondria, and what each one does."


class KokoroProvider:
    name = "kokoro"

    def __init__(
        self, model_dir: Path = MODEL_DIR, threads: int = 0, idle_unload_seconds: int = 300
    ) -> None:
        self._dir = model_dir
        self._threads = threads
        self._idle = idle_unload_seconds
        self._engine: Any = None
        self._warming = False
        self._last_used = 0.0
        self._rtf: float | None = None  # measured seconds of work per second of speech
        self._lock = threading.Lock()  # one line at a time

    @property
    def loaded(self) -> bool:
        return self._engine is not None

    @property
    def realtime_factor(self) -> float | None:
        """How long one second of speech takes to make on this computer right now (below 1 keeps
        up with playback). Measured on real lines, so it follows battery and load."""
        return None if self._rtf is None else round(self._rtf, 2)

    def check(self) -> str | None:
        if importlib.util.find_spec("kokoro_onnx") is None:
            return "The local voice isn't installed (pip install -r requirements-tts.txt)."
        if any(not (self._dir / f).is_file() for f in (KOKORO_MODEL, KOKORO_VOICES)):
            return "The voice model isn't downloaded (python -m app.scripts.download_voice_model)."
        return None

    def voices(self) -> list[SpeechVoice]:
        return [
            SpeechVoice(voice_id=v, name=name, description=about)
            for v, (name, about) in KOKORO_CAST.items()
        ]

    def _load(self) -> Any:
        if self._engine is None:
            reason = self.check()
            if reason:
                raise SpeechUnavailableError(reason)
            import onnxruntime as ort
            from kokoro_onnx import Kokoro

            options = ort.SessionOptions()
            options.intra_op_num_threads = self._threads or default_threads()
            options.inter_op_num_threads = 1
            # Idle worker threads otherwise spin at 100% between operations: that busy-waiting,
            # not the speech itself, is what kept every core of the laptop busy.
            options.add_session_config_entry("session.intra_op.allow_spinning", "0")
            options.add_session_config_entry("session.inter_op.allow_spinning", "0")
            session = ort.InferenceSession(
                str(self._dir / KOKORO_MODEL), options, providers=["CPUExecutionProvider"]
            )
            self._engine = Kokoro.from_session(session, str(self._dir / KOKORO_VOICES))
            logger.info("Kokoro voice model loaded (%d threads)", options.intra_op_num_threads)
            if self._idle:
                threading.Thread(
                    target=self._unload_when_idle, name="voice-idle", daemon=True
                ).start()
        return self._engine

    def _unload_when_idle(self) -> None:
        """Give the model's memory back when nobody has needed a voice for a while."""
        while True:
            time.sleep(min(30, self._idle))
            with self._lock:
                if self._engine is None:
                    return
                if time.monotonic() - self._last_used >= self._idle:
                    self._engine = None
                    gc.collect()
                    logger.info("Kokoro voice model unloaded after %d idle seconds", self._idle)
                    return

    def perform(self, cues: list[Cue], voice: str, speed: float) -> bytes:
        return perform_by_pace(self, cues, voice, speed)

    def warm(self) -> None:
        """Load the model in the background, so the first line of a lesson isn't the slow one."""
        if self._engine is not None or self._warming or self.check():
            return
        self._warming = True

        def load() -> None:
            try:
                self.synthesize("Ready.", "af_heart", 1.0, 0.5)  # loads the model (not measured)
                # A typical sentence, so the warm-up also measures how fast this computer is.
                self.synthesize(WARM_UP_LINE, "af_heart", 1.0, 0.5)
            except Exception as exc:  # the first real line will report it
                logger.info("Voice model warm-up failed: %s", exc)
            finally:
                self._warming = False

        threading.Thread(target=load, name="voice-warm-up", daemon=True).start()

    def synthesize(self, text: str, voice_id: str, speed: float, exaggeration: float) -> bytes:
        if voice_id not in KOKORO_CAST:
            raise SpeechUnavailableError(f"Unknown voice '{voice_id}'.")
        with self._lock:
            cold = self._engine is None
            engine = self._load()
            self._last_used = time.monotonic()
            began = time.perf_counter()
            lang = "en-gb" if voice_id.startswith("b") else "en-us"
            try:
                samples, rate = engine.create(text, voice=voice_id, speed=speed, lang=lang)
            except Exception as exc:  # phonemiser or runtime failure: the browser voice takes over
                logger.warning("Kokoro could not speak a line: %s", exc)
                raise SpeechUnavailableError("The local voice couldn't say that line.") from exc
            self._last_used = time.monotonic()
            spoken = len(samples) / rate if rate else 0.0
            if spoken > 0.8 and not cold:  # short or first-after-load clips mislead
                rtf = (time.perf_counter() - began) / spoken
                self._rtf = rtf if self._rtf is None else 0.6 * self._rtf + 0.4 * rtf
        return pcm16_wav(samples, rate)


def perform_by_pace(provider: Any, cues: list[Cue], voice: str, speed: float) -> bytes:
    """For voices without emotion control: each stretch of the line at its own pace, with real
    silence where the delivery asks for a pause (suspense, a reveal)."""
    groups: list[tuple[str, float, int]] = []
    for c in cues:
        pace = round(c.pace / 0.02) * 0.02
        if groups and not c.pause_before_ms and abs(groups[-1][1] - pace) < 0.01:
            groups[-1] = (f"{groups[-1][0]} {c.text}", pace, groups[-1][2])
        else:
            groups.append((c.text, pace, c.pause_before_ms))
    clips = [
        (provider.synthesize(text, voice, round(min(1.6, max(0.6, speed * pace)), 3), 0.5), pause)
        for text, pace, pause in groups
    ]
    if len(clips) == 1 and not clips[0][1]:
        return clips[0][0]
    try:
        return join_wavs(clips)
    except ValueError as exc:
        raise SpeechUnavailableError("The voice returned clips it couldn't join.") from exc


class OpenAICompatibleProvider:
    name = "openai_compatible"

    def __init__(
        self, base_url: str, model: str, voices: list[str], api_key: str = "", client: Any = None
    ) -> None:
        import httpx

        self._httpx = httpx
        self.base_url = base_url.rstrip("/")
        self.model = model
        self._voices = voices or ["default"]
        headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
        self._client = client or httpx.Client(timeout=60, headers=headers)

    def check(self) -> str | None:
        return None if self.base_url else "Set TTS_BASE_URL to the speech server's address."

    def voices(self) -> list[SpeechVoice]:
        return [SpeechVoice(voice_id=v, name=v, description="Speech server") for v in self._voices]

    def synthesize(self, text: str, voice_id: str, speed: float, exaggeration: float) -> bytes:
        body = {
            "model": self.model or "tts-1",
            "input": text,
            "voice": voice_id if voice_id in self._voices else self._voices[0],
            "speed": speed,
            "response_format": "wav",
            "exaggeration": exaggeration,  # Chatterbox servers use it; others ignore it
        }
        try:
            response = self._client.post(f"{self.base_url}/audio/speech", json=body)
        except self._httpx.HTTPError as exc:
            raise SpeechUnavailableError(
                f"Couldn't reach the speech server at {self.base_url}."
            ) from exc
        if response.status_code >= 400 or not response.content.startswith(b"RIFF"):
            raise SpeechUnavailableError("The speech server returned an error.")
        return response.content


@lru_cache(maxsize=4)
def _cached(
    provider: str, base_url: str, model: str, voices: str, key: str, threads: int, idle: int = 300
) -> KokoroProvider | OpenAICompatibleProvider | None:
    if provider == "kokoro":
        return KokoroProvider(threads=threads, idle_unload_seconds=idle)
    if provider == "openai_compatible":
        names = [v.strip() for v in voices.split(",") if v.strip()]
        return OpenAICompatibleProvider(base_url, model, names, key)
    return None


def create_provider(settings: Settings) -> KokoroProvider | OpenAICompatibleProvider | None:
    """The configured provider (one per process, so the model is loaded once), or None."""
    return _cached(
        settings.tts_provider.strip().lower(),
        settings.tts_base_url.strip(),
        settings.tts_model.strip(),
        settings.tts_voices.strip(),
        settings.tts_api_key,
        settings.tts_threads,
        settings.tts_idle_unload_seconds,
    )


def get_speech_provider_factory() -> Any:
    """FastAPI dependency; tests override it with a fake provider."""
    return create_provider


@lru_cache(maxsize=4)
def _expressive(provider: str, key: str, model: str, rpm: int) -> Any:
    from app.domains.speech.expressive import GeminiProvider, OrpheusProvider

    if provider == "orpheus":
        return OrpheusProvider(key, model, per_minute=rpm)
    if provider == "gemini":
        return GeminiProvider(key, model, per_minute=rpm)
    return None


def create_expressive_provider(settings: Settings) -> Any:
    """The expressive cloud voice, or None when it isn't set up."""
    name = settings.tts_expressive_provider.strip().lower()
    key = settings.tts_expressive_api_key.strip()
    if not key and name == "orpheus" and settings.llm_provider.strip().lower() == "groq":
        key = settings.llm_api_key.strip()
    if not key and name == "gemini":
        key = settings.gemini_api_key.strip()
    return _expressive(
        name, key, settings.tts_expressive_model.strip(), settings.tts_expressive_rpm
    )


def get_expressive_provider_factory() -> Any:
    """FastAPI dependency; tests override it with a fake provider."""
    return create_expressive_provider

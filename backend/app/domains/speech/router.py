"""Tutor speech endpoints (FYP-26). Every failure is a clear 503 the classroom answers by using the
browser's voice, so a lesson never goes silent because of speech."""

import asyncio
import hashlib
import logging
from dataclasses import replace
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response

from app.api.deps import AppSettings
from app.contracts.speech import SpeechCatalog, SpeechDefault, SpeechRequest
from app.core.config import Settings
from app.core.errors import AppError
from app.domains.speech import delivery, direction
from app.domains.speech.providers import (
    SpeechUnavailableError,
    get_expressive_provider_factory,
    get_speech_provider_factory,
)

router = APIRouter(prefix="/instructor/speech", tags=["speech"])
logger = logging.getLogger("app.speech")

CACHE_FILES = 400
MAX_WAITING = 2  # lines that may wait for the voice; more means the classroom is too far behind
ProviderFactory = Annotated[Any, Depends(get_speech_provider_factory)]
ExpressiveFactory = Annotated[Any, Depends(get_expressive_provider_factory)]


class _Voice:
    """At most `capacity` lines are made at once. The line the student is about to hear waits its
    turn (briefly, and only if its browser is still there); speculative prefetches never wait."""

    def __init__(self, capacity: int = 1) -> None:
        self.lock: asyncio.Lock | asyncio.Semaphore = (
            asyncio.Lock() if capacity == 1 else asyncio.Semaphore(capacity)
        )
        self.waiting = 0


_voice = _Voice()  # the local voice: one line at a time (it uses the computer's CPU)
# The cloud voice: its own queue, and two at once, so the next line can be made while this one is
# said (it costs this computer nothing; the provider's free limits are paced separately).
_cloud = _Voice(capacity=2)


def _provider(settings: Settings, factory: Any) -> tuple[Any, str | None]:
    provider = factory(settings)
    if provider is None:
        name = settings.tts_provider.strip()
        return None, (
            f"TTS_PROVIDER '{name}' isn't supported." if name else "No speech provider is set up."
        )
    return provider, provider.check()


@router.get(
    "/catalog", response_model=SpeechCatalog, summary="[Speech] Natural voices the tutor can use"
)
def get_catalog(
    settings: AppSettings,
    factory: ProviderFactory,
    expressive_factory: ExpressiveFactory,
    warm: bool = False,
) -> SpeechCatalog:
    """`warm=true` loads the voice model in the background. Only asked for when the student uses
    the natural voice, so a browser-voice lesson never pays for the model's memory."""
    expressive = _expressive_catalog(settings, expressive_factory)
    provider, reason = _provider(settings, factory)
    if provider is None or reason:
        return SpeechCatalog(available=False, reason=reason, expressive=expressive)
    if warm and callable(start := getattr(provider, "warm", None)):
        start()
    voices = provider.voices()
    ids = [v.voice_id for v in voices]
    defaults = [
        SpeechDefault(
            personality=pid,
            voice_id=p.voice_id if p.voice_id in ids else ids[i % len(ids)],
            rate=p.rate,
        )
        for i, (pid, p) in enumerate(delivery.PROFILES.items())
    ]
    return SpeechCatalog(
        available=True,
        provider=provider.name,
        voices=voices,
        defaults=defaults,
        loaded=bool(getattr(provider, "loaded", True)),
        realtime_factor=getattr(provider, "realtime_factor", None),
        expressive=expressive,
    )


def _expressive_catalog(settings: Settings, factory: Any) -> SpeechCatalog | None:
    provider = factory(settings)
    if provider is None:
        return None
    reason = provider.check()
    if reason:
        return SpeechCatalog(available=False, provider=provider.name, reason=reason)
    defaults = [
        SpeechDefault(personality=pid, voice_id=provider.default_voice(pid), rate=p.rate)
        for pid, p in delivery.PROFILES.items()
    ]
    return SpeechCatalog(
        available=True, provider=provider.name, voices=provider.voices(), defaults=defaults
    )


def _unavailable(message: str, reason: str = "speech_unavailable") -> AppError:
    return AppError(503, "service_unavailable", message, {"reason": reason})


@router.post(
    "",
    summary="[Speech] Say one line in the tutor's voice (WAV)",
    response_class=Response,
    responses={200: {"content": {"audio/wav": {}}, "description": "A complete WAV file."}},
)
async def speak(
    body: SpeechRequest,
    request: Request,
    settings: AppSettings,
    factory: ProviderFactory,
    expressive_factory: ExpressiveFactory,
) -> Response:
    expressive = body.engine == "expressive"
    if expressive:
        provider = expressive_factory(settings)
        reason = provider.check() if provider else "No expressive voice is set up."
    else:
        provider, reason = _provider(settings, factory)
    if provider is None or reason:
        raise _unavailable(reason or "No speech provider is set up.")
    profile = delivery.profile(body.personality)
    ids = [v.voice_id for v in provider.voices()]
    if body.voice_id and body.voice_id not in ids:
        if not expressive:
            raise AppError(422, "validation_error", "Unknown voice.", {"voice_id": body.voice_id})
    if expressive:
        voice = body.voice_id if body.voice_id in ids else provider.default_voice(body.personality)
    else:
        voice = body.voice_id or profile.voice_id
        if voice not in ids:  # a speech server with its own voices: one per personality
            voice = ids[list(delivery.PROFILES).index(body.personality) % len(ids)]
    speed = delivery.speed(body.personality, body.tone, body.rate)
    # How to perform the line (emotion, pace, pauses): the words themselves never change.
    cues = direction.direct(body.text, body.personality, body.tone, body.intensity or 2)
    if not getattr(provider, "expressive", False):
        cues = [
            replace(c, text=delivery.express(c.text, body.personality, body.tone)) for c in cues
        ]
    text = " ".join(f"{c.emotion}:{c.pause_before_ms}:{c.sound}:{c.text}" for c in cues)
    key = "|".join([provider.name, voice, f"{speed:.3f}", f"{profile.exaggeration}", text])
    name = hashlib.sha256(key.encode()).hexdigest()[:40] + ".wav"
    path = settings.resolved_file_storage_dir / "speech" / name
    cached = path.is_file()
    if cached:
        audio = path.read_bytes()
        path.touch()
    else:
        audio = await _synthesize(
            request,
            body.priority,
            provider,
            cues,
            voice,
            speed,
            profile,
            _cloud if expressive else _voice,
        )
        if audio is None:  # the browser stopped waiting: nobody will play this line
            return Response(status_code=204)
        _store(path, audio)
    return Response(
        audio,
        media_type="audio/wav",
        headers={"X-Speech-Cache": "hit" if cached else "miss", "Cache-Control": "no-store"},
    )


async def _synthesize(
    request: Request,
    priority: str,
    provider: Any,
    cues: list[direction.Cue],
    voice: str,
    speed: float,
    profile: Any,
    gate: _Voice,
) -> bytes | None:
    if priority == "ahead" and (gate.lock.locked() or gate.waiting):
        raise _unavailable("The voice is busy with the current line.", "speech_busy")
    if gate.waiting >= MAX_WAITING:
        raise _unavailable("Too many lines are waiting for the voice.", "speech_busy")
    gate.waiting += 1
    try:
        while True:  # wait for the voice, but give up as soon as the browser has gone
            try:
                await asyncio.wait_for(gate.lock.acquire(), timeout=0.25)
                break
            except TimeoutError:
                if await request.is_disconnected():
                    return None
    finally:
        gate.waiting -= 1
    try:
        if await request.is_disconnected():
            return None
        perform = getattr(provider, "perform", None)
        if callable(perform):
            return await run_in_threadpool(perform, cues, voice, speed)
        words = " ".join(c.text for c in cues)
        return await run_in_threadpool(
            provider.synthesize, words, voice, speed, profile.exaggeration
        )
    except SpeechUnavailableError as exc:
        reason = "speech_quota" if "limit" in str(exc) else "speech_unavailable"
        raise _unavailable(str(exc), reason) from exc
    finally:
        gate.lock.release()


def _store(path: Path, audio: bytes) -> None:
    """Best-effort cache, so replays and repeated lines are instant."""
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        part = path.with_suffix(f".{id(audio)}.part")
        part.write_bytes(audio)
        part.replace(path)
        files = sorted(path.parent.glob("*.wav"), key=lambda f: f.stat().st_mtime)
        for old in files[: max(0, len(files) - CACHE_FILES)]:
            old.unlink(missing_ok=True)
    except OSError as exc:
        logger.info("Speech cache not written: %s", exc)

"""Tutor speech endpoints (FYP-26). Every failure is a clear 503 the classroom answers by using the
browser's voice, so a lesson never goes silent because of speech."""

import asyncio
import hashlib
import logging
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response

from app.api.deps import AppSettings
from app.contracts.speech import SpeechCatalog, SpeechDefault, SpeechRequest
from app.core.config import Settings
from app.core.errors import AppError
from app.domains.speech import delivery
from app.domains.speech.providers import SpeechUnavailableError, get_speech_provider_factory

router = APIRouter(prefix="/instructor/speech", tags=["speech"])
logger = logging.getLogger("app.speech")

CACHE_FILES = 400
MAX_WAITING = 2  # lines that may wait for the voice; more means the classroom is too far behind
ProviderFactory = Annotated[Any, Depends(get_speech_provider_factory)]


class _Voice:
    """One line is synthesised at a time. The line the student is about to hear waits its turn
    (briefly, and only if its browser is still there); speculative prefetches never wait."""

    def __init__(self) -> None:
        self.lock = asyncio.Lock()
        self.waiting = 0


_voice = _Voice()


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
    settings: AppSettings, factory: ProviderFactory, warm: bool = False
) -> SpeechCatalog:
    """`warm=true` loads the voice model in the background. Only asked for when the student uses
    the natural voice, so a browser-voice lesson never pays for the model's memory."""
    provider, reason = _provider(settings, factory)
    if provider is None or reason:
        return SpeechCatalog(available=False, reason=reason)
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
    body: SpeechRequest, request: Request, settings: AppSettings, factory: ProviderFactory
) -> Response:
    provider, reason = _provider(settings, factory)
    if provider is None or reason:
        raise _unavailable(reason or "No speech provider is set up.")
    profile = delivery.profile(body.personality)
    ids = [v.voice_id for v in provider.voices()]
    if body.voice_id and body.voice_id not in ids:
        raise AppError(422, "validation_error", "Unknown voice.", {"voice_id": body.voice_id})
    voice = body.voice_id or profile.voice_id
    if voice not in ids:  # a speech server with its own voices: one per personality
        voice = ids[list(delivery.PROFILES).index(body.personality) % len(ids)]
    speed = delivery.speed(body.personality, body.tone, body.rate)
    text = delivery.express(body.text, body.personality, body.tone)
    key = "|".join([provider.name, voice, f"{speed:.3f}", f"{profile.exaggeration}", text])
    name = hashlib.sha256(key.encode()).hexdigest()[:40] + ".wav"
    path = settings.resolved_file_storage_dir / "speech" / name
    cached = path.is_file()
    if cached:
        audio = path.read_bytes()
        path.touch()
    else:
        audio = await _synthesize(request, body.priority, provider, text, voice, speed, profile)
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
    text: str,
    voice: str,
    speed: float,
    profile: Any,
) -> bytes | None:
    if priority == "ahead" and (_voice.lock.locked() or _voice.waiting):
        raise _unavailable("The voice is busy with the current line.", "speech_busy")
    if _voice.waiting >= MAX_WAITING:
        raise _unavailable("Too many lines are waiting for the voice.", "speech_busy")
    _voice.waiting += 1
    try:
        while True:  # wait for the voice, but give up as soon as the browser has gone
            try:
                await asyncio.wait_for(_voice.lock.acquire(), timeout=0.25)
                break
            except TimeoutError:
                if await request.is_disconnected():
                    return None
    finally:
        _voice.waiting -= 1
    try:
        if await request.is_disconnected():
            return None
        return await run_in_threadpool(
            provider.synthesize, text, voice, speed, profile.exaggeration
        )
    except SpeechUnavailableError as exc:
        raise _unavailable(str(exc)) from exc
    finally:
        _voice.lock.release()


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

"""Tutor speech endpoints (FYP-26). Every failure is a clear 503 the classroom answers by using the
browser's voice, so a lesson never goes silent because of speech."""

import hashlib
import logging
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, Depends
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
ProviderFactory = Annotated[Any, Depends(get_speech_provider_factory)]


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
def get_catalog(settings: AppSettings, factory: ProviderFactory) -> SpeechCatalog:
    provider, reason = _provider(settings, factory)
    if provider is None or reason:
        return SpeechCatalog(available=False, reason=reason)
    if callable(warm := getattr(provider, "warm", None)):
        warm()  # the classroom asks for this as it opens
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
    return SpeechCatalog(available=True, provider=provider.name, voices=voices, defaults=defaults)


def _unavailable(message: str) -> AppError:
    return AppError(503, "service_unavailable", message, {"reason": "speech_unavailable"})


@router.post(
    "",
    summary="[Speech] Say one line in the tutor's voice (WAV)",
    response_class=Response,
    responses={200: {"content": {"audio/wav": {}}, "description": "A complete WAV file."}},
)
def speak(body: SpeechRequest, settings: AppSettings, factory: ProviderFactory) -> Response:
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
        try:
            audio = provider.synthesize(text, voice, speed, profile.exaggeration)
        except SpeechUnavailableError as exc:
            raise _unavailable(str(exc)) from exc
        _store(path, audio)
    return Response(
        audio,
        media_type="audio/wav",
        headers={"X-Speech-Cache": "hit" if cached else "miss", "Cache-Control": "no-store"},
    )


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

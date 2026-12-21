"""AI provider configuration checks.

Provider SDKs live with the features that use them (e.g. the Groq adapters for P08 in
`app/domains/teacher/providers.py`). Feature owners call the `require_*` helpers at the top of
AI-dependent endpoints so a missing key produces a clear 503 `ai_not_configured` error
instead of a crash.
"""

from app.contracts.common import AIConfigurationStatus, ProviderStatus
from app.core.config import Settings
from app.core.errors import AppError


def _status(provider: str, key: str) -> ProviderStatus:
    return ProviderStatus(provider=provider or None, configured=bool(provider and key))


# LLM providers that run locally (free, no key): Ollama, LM Studio, llama.cpp server, vLLM.
LOCAL_LLM_PROVIDERS = {"ollama", "openai_compatible", "lmstudio", "llamacpp"}


def _llm_status(settings: Settings) -> ProviderStatus:
    provider = settings.llm_provider.strip().lower()
    if provider in LOCAL_LLM_PROVIDERS:
        return ProviderStatus(provider=provider, configured=True)
    return _status(settings.llm_provider, settings.llm_api_key)


# Speech providers that run locally (free, no key).
LOCAL_TTS_PROVIDERS = {"kokoro", "openai_compatible"}


def _tts_status(settings: Settings) -> ProviderStatus:
    provider = settings.tts_provider.strip().lower()
    if provider in LOCAL_TTS_PROVIDERS:
        return ProviderStatus(provider=provider, configured=True)
    return _status(settings.tts_provider, settings.tts_api_key)


def ai_status(settings: Settings) -> AIConfigurationStatus:
    return AIConfigurationStatus(
        llm=_llm_status(settings),
        speech_to_text=_status(settings.stt_provider, settings.stt_api_key),
        text_to_speech=_tts_status(settings),
    )


def _require(configured: bool, capability: str, variables: list[str]) -> None:
    if not configured:
        raise AppError(
            503,
            "ai_not_configured",
            f"{capability} is not configured. Set {', '.join(variables)} in .env.",
            {"capability": capability, "variables": variables},
        )


def require_llm(settings: Settings) -> None:
    _require(ai_status(settings).llm.configured, "LLM", ["LLM_PROVIDER", "LLM_API_KEY"])


def require_speech_to_text(settings: Settings) -> None:
    _require(
        ai_status(settings).speech_to_text.configured,
        "Speech-to-text",
        ["STT_PROVIDER", "STT_API_KEY"],
    )


def require_text_to_speech(settings: Settings) -> None:
    _require(
        ai_status(settings).text_to_speech.configured,
        "Text-to-speech",
        ["TTS_PROVIDER", "TTS_API_KEY"],
    )

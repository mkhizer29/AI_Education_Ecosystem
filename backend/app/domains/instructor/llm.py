"""LLM adapter for the instructor. The only module that talks to a provider SDK.

`TeachingModel` is the small interface the service depends on; `AnthropicTeachingModel` is
the current implementation (Claude via the official `anthropic` SDK). To switch provider, add
another class with the same `generate` method and a branch in `create_teaching_model`.

Cost and runaway guards: bounded output tokens, a request timeout with one retry, and a
bounded conversation window (see `service.MAX_HISTORY_MESSAGES`).
"""

import logging
from collections.abc import Callable
from typing import Any, Protocol

from app.core.ai import require_llm
from app.core.config import Settings
from app.core.errors import AppError

from .replies import REPLY_SCHEMA

logger = logging.getLogger("app.instructor")

DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-5"
# Models that accept server-side refusal fallbacks (`fallbacks: "default"`).
_FALLBACK_MODELS = {
    "claude-opus-5-5",
    "claude-opus-5",
    "claude-sonnet-5-5",
    "claude-fable-5-1",
    "claude-fable-5-2",
}
MAX_OUTPUT_TOKENS = 8000  # includes adaptive-thinking tokens; replies themselves are short
EFFORT = "medium"
REQUEST_TIMEOUT_S = 60.0
MAX_RETRIES = 1


class TeachingModel(Protocol):
    def generate(self, *, system: str, messages: list[dict[str, Any]]) -> str:
        """Return the raw reply (JSON text matching `REPLY_SCHEMA`). Raise `AppError` on failure."""
        ...


def provider_unavailable(message: str, reason: str) -> AppError:
    return AppError(503, "service_unavailable", message, {"reason": reason})


class AnthropicTeachingModel:
    def __init__(self, api_key: str, model: str) -> None:
        import anthropic  # imported lazily so the app starts even if the SDK is missing

        self._anthropic = anthropic
        self._client = anthropic.Anthropic(
            api_key=api_key, timeout=REQUEST_TIMEOUT_S, max_retries=MAX_RETRIES
        )
        self.model = model

    def generate(self, *, system: str, messages: list[dict[str, Any]]) -> str:
        a = self._anthropic
        extra: dict[str, Any] = {}
        if self.model in _FALLBACK_MODELS:
            # Re-run a policy refusal on a fallback model inside the same call.
            extra = {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}
        try:
            response = self._client.beta.messages.create(
                model=self.model,
                max_tokens=MAX_OUTPUT_TOKENS,
                system=system,
                messages=messages,
                cache_control={"type": "ephemeral"},
                output_config={
                    "effort": EFFORT,
                    "format": {"type": "json_schema", "schema": REPLY_SCHEMA},
                },
                **extra,
            )
        except a.AuthenticationError as exc:
            raise AppError(
                503,
                "ai_not_configured",
                "The LLM provider rejected the API key. Check LLM_API_KEY in .env.",
                {"capability": "LLM", "variables": ["LLM_API_KEY"], "reason": "invalid_api_key"},
            ) from exc
        except (a.PermissionDeniedError, a.NotFoundError) as exc:
            raise AppError(
                503,
                "ai_not_configured",
                f"The LLM provider refused model '{self.model}'. Check LLM_MODEL in .env.",
                {"capability": "LLM", "variables": ["LLM_MODEL"], "reason": "model_unavailable"},
            ) from exc
        except a.RateLimitError as exc:
            raise provider_unavailable(
                "The AI instructor is busy right now. Please try again shortly.", "rate_limited"
            ) from exc
        except a.APITimeoutError as exc:
            raise provider_unavailable(
                "The AI instructor took too long to answer. Please try again.", "timeout"
            ) from exc
        except a.APIConnectionError as exc:
            raise provider_unavailable(
                "Couldn't reach the AI provider. Check the internet connection.", "connection"
            ) from exc
        except a.APIStatusError as exc:
            logger.error("LLM provider error %s: %s", exc.status_code, exc.message)
            raise provider_unavailable(
                "The AI provider returned an error. Please try again.", "provider_error"
            ) from exc

        if response.stop_reason == "refusal":
            raise provider_unavailable(
                "The AI instructor couldn't answer that message. Try rephrasing it.", "refusal"
            )
        if response.stop_reason == "max_tokens":
            logger.warning("Instructor reply hit max_tokens (%s).", MAX_OUTPUT_TOKENS)
        # If a fallback model took over mid-reply, only the text after the switch point is the
        # final answer; text before a `fallback` block came from the model that declined.
        parts: list[str] = []
        for block in response.content:
            kind = getattr(block, "type", None)
            if kind == "fallback":
                parts = []
            elif kind == "text":
                parts.append(block.text)
        return "".join(parts)


def create_teaching_model(settings: Settings) -> TeachingModel:
    """Build the configured model. Missing credentials -> 503 `ai_not_configured`."""
    require_llm(settings)
    provider = settings.llm_provider.strip().lower()
    if provider in ("anthropic", "claude"):
        return AnthropicTeachingModel(
            settings.llm_api_key, settings.llm_model.strip() or DEFAULT_ANTHROPIC_MODEL
        )
    raise AppError(
        503,
        "ai_not_configured",
        f"LLM_PROVIDER '{settings.llm_provider}' is not supported by the instructor yet. "
        "Use 'anthropic'.",
        {"capability": "LLM", "variables": ["LLM_PROVIDER"], "reason": "unsupported_provider"},
    )


ModelFactory = Callable[[Settings], TeachingModel]


def get_model_factory() -> ModelFactory:
    """FastAPI dependency; tests override it to inject a fake model."""
    return create_teaching_model

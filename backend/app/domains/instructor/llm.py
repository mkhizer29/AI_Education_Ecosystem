"""LLM adapter for the instructor. The only module that talks to a provider SDK.

`TeachingModel` is the small interface the service depends on. Implementations:
- `GroqTeachingModel` (`LLM_PROVIDER=groq`, default model `openai/gpt-oss-20b`, free tier): the
  same Groq key and process-wide rate-limit pacer as the teacher Virtual TA, so one `.env`
  powers both modules. Added during prototype integration.
- `AnthropicTeachingModel` (`LLM_PROVIDER=anthropic`, optional): Claude via the `anthropic` SDK.
To switch provider, add another class with the same `generate` method and a branch in
`create_teaching_model`.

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
DEFAULT_GROQ_MODEL = "openai/gpt-oss-20b"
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


# --- Groq (free tier) ------------------------------------------------------------------------

GROQ_MAX_OUTPUT_TOKENS = 2500  # hard cap: JSON reply incl. board items + short ("low") reasoning
# Tokens reserved per reply when pacing. Typical replies are far below the cap; reserving the
# whole cap would allow only ~1 student message per minute on the free tier (8K tokens/minute).
GROQ_PACING_OUTPUT_TOKENS = 1000
GROQ_MAX_WAIT_S = 20.0  # interactive: fail fast with a retry hint instead of waiting a minute


def _groq_unavailable(message: str, reason: str, retry_after: float | None = None) -> AppError:
    details: dict[str, Any] = {"reason": reason}
    if retry_after:
        details["retry_after_seconds"] = max(1, round(retry_after))
    return AppError(503, "service_unavailable", message, details)


class GroqTeachingModel:
    """Groq chat completions with strict JSON-schema output (`REPLY_SCHEMA`).

    The conversation is sent as system + alternating user/assistant turns, exactly as built by
    the service. Oldest turns are dropped only if the request would not fit the free tier's
    tokens-per-minute budget; the latest student message is always kept.
    """

    def __init__(
        self,
        api_key: str,
        model: str,
        *,
        tokens_per_minute: int | None,
        requests_per_minute: int,
        client: Any = None,
    ) -> None:
        import groq  # lazy, like the Anthropic SDK

        from app.domains.teacher.providers import shared_pacer

        self._groq = groq
        self._client = client or groq.Groq(
            api_key=api_key, timeout=REQUEST_TIMEOUT_S, max_retries=MAX_RETRIES
        )
        self.model = model
        self.tokens_per_minute = tokens_per_minute
        # Same key as the teacher module's pacer: both share one free-tier allowance.
        self._pacer = shared_pacer(("groq", "llm", model), requests_per_minute, tokens_per_minute)

    def _fit(self, system: str, messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
        from app.domains.teacher.providers import estimate_tokens

        if not self.tokens_per_minute:
            return messages
        budget = self.tokens_per_minute - GROQ_PACING_OUTPUT_TOKENS
        kept = list(messages)
        while len(kept) > 1 and estimate_tokens(system, *(m["content"] for m in kept)) > budget:
            kept = kept[2:] if len(kept) > 2 else kept[1:]  # drop the oldest user/assistant pair
        while len(kept) > 1 and kept[0]["role"] != "user":
            kept = kept[1:]
        if len(kept) < len(messages):
            logger.info("Instructor history trimmed to %d turns for the Groq budget", len(kept))
        return kept

    def generate(self, *, system: str, messages: list[dict[str, Any]]) -> str:
        from app.domains.teacher.providers import PacerTimeout, estimate_tokens

        g = self._groq
        turns = self._fit(system, messages)
        prompt_tokens = estimate_tokens(system, *(m["content"] for m in turns))
        try:
            self._pacer.acquire(
                prompt_tokens + GROQ_PACING_OUTPUT_TOKENS,
                max_wait=GROQ_MAX_WAIT_S,
            )
        except PacerTimeout as exc:
            raise _groq_unavailable(
                "The free AI limit for this minute is used up. Please try again in a moment.",
                "rate_limited",
                exc.retry_after,
            ) from exc
        try:
            response = self._client.chat.completions.create(
                model=self.model,
                messages=[{"role": "system", "content": system}, *turns],
                response_format={
                    "type": "json_schema",
                    "json_schema": {
                        "name": "instructor_reply",
                        "strict": True,
                        "schema": REPLY_SCHEMA,
                    },
                },
                reasoning_effort="low",
                include_reasoning=False,
                max_completion_tokens=GROQ_MAX_OUTPUT_TOKENS,
            )
        except g.AuthenticationError as exc:
            raise AppError(
                503,
                "ai_not_configured",
                "The LLM provider rejected the API key. Check LLM_API_KEY in .env.",
                {"capability": "LLM", "variables": ["LLM_API_KEY"], "reason": "invalid_api_key"},
            ) from exc
        except (g.PermissionDeniedError, g.NotFoundError) as exc:
            raise AppError(
                503,
                "ai_not_configured",
                f"The LLM provider refused model '{self.model}'. Check LLM_MODEL in .env.",
                {"capability": "LLM", "variables": ["LLM_MODEL"], "reason": "model_unavailable"},
            ) from exc
        except g.RateLimitError as exc:
            raise _groq_unavailable(
                "The AI instructor is busy right now. Please try again shortly.", "rate_limited"
            ) from exc
        except g.APITimeoutError as exc:
            raise _groq_unavailable(
                "The AI instructor took too long to answer. Please try again.", "timeout"
            ) from exc
        except g.APIConnectionError as exc:
            raise _groq_unavailable(
                "Couldn't reach the AI provider. Check the internet connection.", "connection"
            ) from exc
        except g.BadRequestError as exc:
            # e.g. `json_validate_failed`: the model's output didn't match the reply schema.
            logger.warning("Groq rejected the instructor request/output (HTTP 400)")
            raise _groq_unavailable(
                "The AI instructor couldn't produce a valid answer. Please try again.",
                "bad_response",
            ) from exc
        except g.APIStatusError as exc:
            logger.error("LLM provider error %s", exc.status_code)
            raise _groq_unavailable(
                "The AI provider returned an error. Please try again.", "provider_error"
            ) from exc
        choice = response.choices[0]
        if choice.finish_reason == "length":
            # replies.py recovers the explanation text from cut-off JSON (no invented board).
            logger.warning("Instructor reply hit max tokens (%s).", GROQ_MAX_OUTPUT_TOKENS)
        return choice.message.content or ""


def create_teaching_model(settings: Settings) -> TeachingModel:
    """Build the configured model. Missing credentials -> 503 `ai_not_configured`."""
    require_llm(settings)
    provider = settings.llm_provider.strip().lower()
    if provider == "groq":
        return GroqTeachingModel(
            settings.llm_api_key,
            settings.llm_model.strip() or DEFAULT_GROQ_MODEL,
            tokens_per_minute=settings.llm_tokens_per_minute,
            requests_per_minute=settings.llm_requests_per_minute,
        )
    if provider in ("anthropic", "claude"):
        return AnthropicTeachingModel(
            settings.llm_api_key, settings.llm_model.strip() or DEFAULT_ANTHROPIC_MODEL
        )
    raise AppError(
        503,
        "ai_not_configured",
        f"LLM_PROVIDER '{settings.llm_provider}' is not supported by the instructor yet. "
        "Use 'groq' or 'anthropic'.",
        {"capability": "LLM", "variables": ["LLM_PROVIDER"], "reason": "unsupported_provider"},
    )


ModelFactory = Callable[[Settings], TeachingModel]


def get_model_factory() -> ModelFactory:
    """FastAPI dependency; tests override it to inject a fake model."""
    return create_teaching_model

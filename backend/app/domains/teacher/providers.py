"""AI provider adapters for recording processing (P08). Owner: Khizer.

The rest of P08 depends only on two small interfaces:

- `SpeechToText.transcribe(path, ...)` -> `TranscriptionResult` with real, chunk-relative segment
  timestamps (seconds), as returned by the provider.
- `JsonLLM.complete_json(...)` -> a dict that matches the given JSON Schema.

`ProcessingProviders` builds them from settings. Only `groq` is implemented today
(speech: `whisper-large-v3-turbo`, summaries: `openai/gpt-oss-20b`, both on the free tier). Adding
another provider means adding one adapter class and one branch in `ProcessingProviders`.

Provider failures are converted to `ProviderError(kind=...)` so callers never see SDK types,
API keys or raw provider responses. There is deliberately no automatic fallback to a paid provider.
"""

import json
import logging
import math
import threading
import time
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal, Protocol

from app.core.ai import require_llm, require_speech_to_text
from app.core.config import Settings
from app.core.errors import AppError
from app.core.net import groq_client
from app.core.telemetry import observe_ai_call, record_refused

logger = logging.getLogger("app.teacher.providers")

SUPPORTED_PROVIDERS = ("groq",)
DEFAULT_MODELS = {
    # whisper-large-v3 (not -turbo): better on mixed English/Urdu (code-switched) speech.
    "groq": {"stt": "whisper-large-v3", "llm": "openai/gpt-oss-20b"},
}
# Bounded provider calls: the SDK retries connection errors, 408/409/429 and 5xx with backoff,
# honouring `retry-after` on 429 (free-tier per-minute limits).
REQUEST_TIMEOUT_SECONDS = 120.0
MAX_RETRIES = 3
INTERACTIVE_MAX_WAIT_SECONDS = 12.0
INTERACTIVE_TIMEOUT_SECONDS = 30.0

ProviderErrorKind = Literal["rate_limited", "unavailable", "auth", "bad_request", "bad_response"]


class ProviderError(Exception):
    def __init__(
        self, kind: ProviderErrorKind, message: str, retry_after: float | None = None
    ) -> None:
        super().__init__(message)
        self.kind = kind
        self.message = message
        self.retry_after = retry_after


class PacerTimeout(Exception):
    """Raised instead of waiting longer than an interactive caller allows."""

    def __init__(self, retry_after: float) -> None:
        super().__init__(f"retry after {retry_after:.0f}s")
        self.retry_after = retry_after


@dataclass(frozen=True)
class RawSegment:
    """One provider segment; times are seconds relative to the submitted audio chunk."""

    start: float
    end: float
    text: str
    no_speech_prob: float | None = None
    avg_logprob: float | None = None
    compression_ratio: float | None = None


@dataclass(frozen=True)
class TranscriptionResult:
    segments: list[RawSegment]
    language: str | None = None


class SpeechToText(Protocol):
    name: str

    def transcribe(
        self,
        path: Path,
        *,
        duration_seconds: float,
        language: str | None,
        prompt: str | None = None,
    ) -> TranscriptionResult: ...


class JsonLLM(Protocol):
    name: str

    def complete_json(
        self,
        *,
        system: str,
        user: str,
        schema_name: str,
        schema: dict[str, Any],
        max_output_tokens: int,
    ) -> dict[str, Any]: ...


# --- Pacing ----------------------------------------------------------------------------------


class Pacer:
    """Sliding-window limiter (requests and optional tokens per minute), shared per process.

    Keeps calls under the provider's free-tier limits proactively; the SDK's retry-on-429 stays
    as the safety net. Blocking is fine: calls run in background jobs, never in a request.
    """

    def __init__(
        self,
        requests_per_minute: int,
        tokens_per_minute: int | None = None,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self.rpm, self.tpm = requests_per_minute, tokens_per_minute
        self._clock, self._sleep = clock, sleep
        self._events: deque[tuple[float, int]] = deque()
        self._lock = threading.Lock()

    def acquire(self, tokens: int = 0, max_wait: float | None = None) -> float:
        """Block until a request of `tokens` fits the last 60 s window; return seconds waited.

        With `max_wait`, raise `PacerTimeout` instead of waiting longer (interactive calls).
        """
        waited = 0.0
        with self._lock:
            while True:
                now = self._clock()
                while self._events and now - self._events[0][0] >= 60:
                    self._events.popleft()
                used = sum(t for _, t in self._events)
                fits_tokens = self.tpm is None or not self._events or used + tokens <= self.tpm
                if len(self._events) < self.rpm and fits_tokens:
                    self._events.append((now, tokens))
                    return waited
                delay = max(0.05, self._events[0][0] + 60 - now)
                if max_wait is not None and waited + delay > max_wait:
                    raise PacerTimeout(waited + delay)
                self._sleep(delay)
                waited += delay


_PACERS: dict[tuple, Pacer] = {}
_PACERS_LOCK = threading.Lock()


def shared_pacer(key: tuple, requests_per_minute: int, tokens_per_minute: int | None = None):
    """One pacer per (provider, capability, model) for the whole process."""
    with _PACERS_LOCK:
        pacer = _PACERS.get(key)
        if pacer is None or (pacer.rpm, pacer.tpm) != (requests_per_minute, tokens_per_minute):
            pacer = _PACERS[key] = Pacer(requests_per_minute, tokens_per_minute)
        return pacer


def estimate_tokens(*texts: str) -> int:
    """Rough token estimate (UTF-8 bytes / 3): conservative for Urdu script, fine for English."""
    return math.ceil(sum(len(t.encode("utf-8")) for t in texts) / 3)


# --- Groq ------------------------------------------------------------------------------------


def _to_dict(obj: Any) -> dict[str, Any]:
    if isinstance(obj, dict):
        return obj
    for method in ("to_dict", "model_dump"):
        if hasattr(obj, method):
            return getattr(obj, method)()
    return dict(obj)


def _float_or_none(value: Any) -> float | None:
    try:
        return None if value is None else float(value)
    except (TypeError, ValueError):
        return None


def _error_code(exc: Any) -> str | None:
    body = getattr(exc, "body", None)
    body = body.get("error", body) if isinstance(body, dict) else None
    return body.get("code") if isinstance(body, dict) else None


def _translate_groq_error(exc: Exception, what: str) -> ProviderError:
    import groq

    if isinstance(exc, groq.RateLimitError):
        return ProviderError(
            "rate_limited",
            f"The {what} provider's rate limit was reached (Groq free tier). "
            "Wait a minute, then try again.",
        )
    if isinstance(exc, groq.AuthenticationError | groq.PermissionDeniedError):
        return ProviderError(
            "auth", f"The {what} provider rejected the configured API key. Check it in .env."
        )
    if isinstance(exc, groq.APIConnectionError):  # includes APITimeoutError
        return ProviderError(
            "unavailable", f"Could not reach the {what} provider (network error or timeout)."
        )
    if isinstance(exc, groq.BadRequestError) and _error_code(exc) == "json_validate_failed":
        # The model's own output broke the JSON schema: our request was fine.
        return ProviderError("bad_response", f"The {what} returned output in the wrong format.")
    if isinstance(exc, groq.APIStatusError):
        if exc.status_code >= 500 or exc.status_code == 498:
            return ProviderError(
                "unavailable", f"The {what} provider is temporarily unavailable. Try again later."
            )
        return ProviderError(
            "bad_request", f"The {what} provider rejected the request (HTTP {exc.status_code})."
        )
    return ProviderError("unavailable", f"The {what} provider call failed.")


def _groq_client(api_key: str, *, interactive: bool = False):
    """Background work waits and retries. A person waiting gets a quick answer they can repeat:
    the SDK's own retries can wait a minute for a rate limit."""
    if interactive:
        return groq_client(api_key, timeout=INTERACTIVE_TIMEOUT_SECONDS, max_retries=0)
    return groq_client(api_key, timeout=REQUEST_TIMEOUT_SECONDS, max_retries=MAX_RETRIES)


@dataclass
class GroqSpeechToText:
    api_key: str
    model: str
    name: str = "groq"
    client: Any = field(default=None, repr=False)
    pacer: Pacer | None = field(default=None, repr=False)

    def __post_init__(self) -> None:
        if self.client is None:
            self.client = _groq_client(self.api_key)

    def transcribe(
        self,
        path: Path,
        *,
        duration_seconds: float,
        language: str | None,
        prompt: str | None = None,
    ) -> TranscriptionResult:
        import groq

        params: dict[str, Any] = {
            "model": self.model,
            "response_format": "verbose_json",
            "timestamp_granularities": ["segment"],
            "temperature": 0.0,
        }
        if language:  # blank = Whisper auto-detects the language of each chunk
            params["language"] = language
        if prompt:
            params["prompt"] = prompt
        if self.pacer:
            self.pacer.acquire()
        try:
            with observe_ai_call("transcription", "stt", self.name, self.model) as call:
                call.audio_seconds = duration_seconds
                with path.open("rb") as audio:
                    response = self.client.audio.transcriptions.create(
                        file=(path.name, audio, "audio/flac"), **params
                    )
        except groq.APIError as exc:
            raise _translate_groq_error(exc, "speech-to-text") from exc
        return parse_verbose_transcription(_to_dict(response), language)


def parse_verbose_transcription(data: dict[str, Any], language: str | None) -> TranscriptionResult:
    """Map a `verbose_json` transcription to provider-neutral segments (times unchanged)."""
    raw_segments = data.get("segments")
    if raw_segments is None:
        if (data.get("text") or "").strip():
            raise ProviderError(
                "bad_response", "The speech-to-text response did not include segment timestamps."
            )
        raw_segments = []
    segments = []
    for item in raw_segments:
        item = _to_dict(item)
        start, end = _float_or_none(item.get("start")), _float_or_none(item.get("end"))
        if start is None or end is None:
            continue
        segments.append(
            RawSegment(
                start=start,
                end=end,
                text=str(item.get("text") or ""),
                no_speech_prob=_float_or_none(item.get("no_speech_prob")),
                avg_logprob=_float_or_none(item.get("avg_logprob")),
                compression_ratio=_float_or_none(item.get("compression_ratio")),
            )
        )
    detected = data.get("language")
    return TranscriptionResult(
        segments=segments,
        language=(language or (str(detected).strip().lower() if detected else None)) or None,
    )


@dataclass
class GroqJsonLLM:
    api_key: str
    model: str
    name: str = "groq"
    client: Any = field(default=None, repr=False)
    pacer: Pacer | None = field(default=None, repr=False)
    # Interactive callers (Virtual TA) fail fast instead of waiting for the per-minute window.
    max_wait: float | None = None

    def __post_init__(self) -> None:
        if self.client is None:
            self.client = _groq_client(self.api_key, interactive=self.max_wait is not None)

    def complete_json(
        self,
        *,
        system: str,
        user: str,
        schema_name: str,
        schema: dict[str, Any],
        max_output_tokens: int,
    ) -> dict[str, Any]:
        import groq

        if self.pacer:
            prompt_tokens = estimate_tokens(system, user)
            try:
                self.pacer.acquire(
                    prompt_tokens + min(max_output_tokens, prompt_tokens + 300),
                    max_wait=self.max_wait,
                )
            except PacerTimeout as exc:
                record_refused(schema_name, "llm", self.name, self.model)
                seconds = max(1, round(exc.retry_after))
                raise ProviderError(
                    "rate_limited",
                    f"The free-tier AI limit for this minute is used up. Try again in about "
                    f"{seconds} seconds.",
                    retry_after=seconds,
                ) from exc
        try:
            with observe_ai_call(schema_name, "llm", self.name, self.model) as call:
                response = self.client.chat.completions.create(
                    model=self.model,
                    messages=[
                        {"role": "system", "content": system},
                        {"role": "user", "content": user},
                    ],
                    response_format={
                        "type": "json_schema",
                        "json_schema": {"name": schema_name, "strict": True, "schema": schema},
                    },
                    # GPT-OSS reasoning: keep it short and out of the response to save tokens/TPM.
                    reasoning_effort="low",
                    include_reasoning=False,
                    max_completion_tokens=max_output_tokens,
                )
                call.usage(response)
        except groq.APIError as exc:
            raise _translate_groq_error(exc, "LLM") from exc
        choice = response.choices[0]
        if choice.finish_reason == "length":
            raise ProviderError("bad_response", "The LLM response was cut off by the output limit.")
        try:
            return json.loads(choice.message.content or "")
        except json.JSONDecodeError as exc:
            raise ProviderError("bad_response", "The LLM response was not valid JSON.") from exc


# --- Factory ---------------------------------------------------------------------------------


def _unsupported(capability: str, provider: str, variable: str) -> AppError:
    return AppError(
        503,
        "ai_not_configured",
        f"{capability} provider '{provider}' is not supported yet. "
        f"Set {variable} to one of: {', '.join(SUPPORTED_PROVIDERS)}.",
        {"capability": capability, "variables": [variable]},
    )


class ProcessingProviders:
    """Builds the configured adapters on demand; raises 503 `ai_not_configured` when unusable."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def check_speech_to_text(self) -> None:
        require_speech_to_text(self.settings)
        provider = self.settings.stt_provider.strip().lower()
        if provider not in SUPPORTED_PROVIDERS:
            raise _unsupported("Speech-to-text", provider, "STT_PROVIDER")

    def check_llm(self) -> None:
        require_llm(self.settings)
        provider = self.settings.llm_provider.strip().lower()
        if provider not in SUPPORTED_PROVIDERS:
            raise _unsupported("LLM", provider, "LLM_PROVIDER")

    def speech_to_text(self) -> SpeechToText:
        self.check_speech_to_text()
        model = self.settings.stt_model or DEFAULT_MODELS["groq"]["stt"]
        pacer = shared_pacer(("groq", "stt", model), self.settings.stt_requests_per_minute)
        return GroqSpeechToText(api_key=self.settings.stt_api_key, model=model, pacer=pacer)

    def llm(self, *, interactive: bool = False) -> JsonLLM:
        """`interactive=True` (Virtual TA requests): never wait long for the rate-limit window."""
        self.check_llm()
        model = self.llm_model
        pacer = shared_pacer(
            ("groq", "llm", model),
            self.settings.llm_requests_per_minute,
            self.settings.llm_tokens_per_minute,
        )
        return GroqJsonLLM(
            api_key=self.settings.llm_api_key,
            model=model,
            pacer=pacer,
            max_wait=INTERACTIVE_MAX_WAIT_SECONDS if interactive else None,
        )

    @property
    def llm_model(self) -> str:
        return self.settings.llm_model or DEFAULT_MODELS["groq"]["llm"]

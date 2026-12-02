"""Request tracing, request timings and AI-call recording (S07).

- Every request has an ID (`X-Request-ID`), in every log line it causes and on every AI call.
- Request timings are kept in memory (recent requests only). No query strings, bodies or IDs of
  people are recorded: only the route template, status and duration.
- AI calls (duration, tokens, outcome) are stored through a sink set by the app, so cost is known
  across restarts. Prompts, answers and keys are never recorded. Recording can never fail a call.
"""

import contextlib
import logging
import math
import re
import threading
import time
import uuid
from collections import deque
from collections.abc import Callable, Iterator
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import Any

logger = logging.getLogger("app.telemetry")

REQUEST_ID_HEADER = "X-Request-ID"
MAX_RECENT_REQUESTS = 5_000
MAX_RECENT_AI_CALLS = 1_000

_request_id: ContextVar[str | None] = ContextVar("request_id", default=None)
_SAFE_ID = re.compile(r"^[A-Za-z0-9-]{8,64}$")


def new_request_id(offered: str | None = None) -> str:
    """Keep a caller's ID when it is safe to log; otherwise make one."""
    return offered if offered and _SAFE_ID.match(offered) else uuid.uuid4().hex[:16]


def current_request_id() -> str | None:
    return _request_id.get()


@contextlib.contextmanager
def request_context(request_id: str) -> Iterator[None]:
    token = _request_id.set(request_id)
    try:
        yield
    finally:
        _request_id.reset(token)


@dataclass(frozen=True)
class RequestRecord:
    at: float  # time.time()
    method: str
    route: str
    status: int
    ms: float


@dataclass
class AiCall:
    feature: str
    kind: str  # llm | stt
    provider: str
    model: str
    at: float = field(default_factory=time.time)
    request_id: str | None = None
    ms: float = 0.0
    outcome: str = "ok"
    prompt_tokens: int = 0
    completion_tokens: int = 0
    audio_seconds: float = 0.0

    def usage(self, response: Any) -> None:
        """Token counts from a provider response, when it reports them."""
        usage = getattr(response, "usage", None)
        for ours, names in (
            ("prompt_tokens", ("prompt_tokens", "input_tokens")),
            ("completion_tokens", ("completion_tokens", "output_tokens")),
        ):
            for name in names:
                value = getattr(usage, name, None)
                if isinstance(value, int) and not isinstance(value, bool) and value >= 0:
                    setattr(self, ours, value)
                    break


AiSink = Callable[[AiCall], None]


class Telemetry:
    """Recent activity of one running app."""

    def __init__(self) -> None:
        self.started_at = time.time()
        self._lock = threading.Lock()
        self._requests: deque[RequestRecord] = deque(maxlen=MAX_RECENT_REQUESTS)
        self._ai: deque[AiCall] = deque(maxlen=MAX_RECENT_AI_CALLS)
        self.sink: AiSink | None = None

    def add_request(self, record: RequestRecord) -> None:
        with self._lock:
            self._requests.append(record)

    def add_ai_call(self, call: AiCall) -> None:
        with self._lock:
            self._ai.append(call)
        if self.sink is not None:
            try:
                self.sink(call)
            except Exception:  # recording must never fail an AI call
                logger.warning("Could not store an AI call record", exc_info=True)

    def requests_since(self, since: float) -> list[RequestRecord]:
        with self._lock:
            return [r for r in self._requests if r.at >= since]

    def ai_calls_since(self, since: float) -> list[AiCall]:
        with self._lock:
            return [c for c in self._ai if c.at >= since]


# The telemetry of the running app. AI adapters have no access to the app, so they use this.
_active: Telemetry | None = None


def activate(telemetry: Telemetry | None) -> None:
    global _active
    _active = telemetry


def deactivate(telemetry: Telemetry) -> None:
    """Forget this app's telemetry (does nothing if another app became active)."""
    if _active is telemetry:
        activate(None)


_OUTCOMES = (
    ("ratelimit", "rate_limited"),
    ("pacertimeout", "rate_limited"),
    ("timeout", "timeout"),
    ("connection", "unreachable"),
    ("authentication", "auth"),
    ("permission", "auth"),
)


def outcome_of(exc: BaseException) -> str:
    """A short, safe label. Never the error text: it may contain provider details."""
    body = getattr(exc, "body", None)
    body = body.get("error", body) if isinstance(body, dict) else {}
    if isinstance(body, dict) and body.get("code") == "json_validate_failed":
        return "bad_output"
    name = type(exc).__name__.lower()
    return next((label for part, label in _OUTCOMES if part in name), "error")


@contextlib.contextmanager
def observe_ai_call(feature: str, kind: str, provider: str, model: str) -> Iterator[AiCall]:
    """Time one provider call and record how it ended. Exceptions pass through unchanged."""
    call = AiCall(feature, kind, provider, model, request_id=current_request_id())
    started = time.perf_counter()
    try:
        yield call
    except BaseException as exc:
        call.outcome = outcome_of(exc)
        raise
    finally:
        call.ms = (time.perf_counter() - started) * 1000
        if _active is not None:
            _active.add_ai_call(call)
        if call.outcome != "ok":
            logger.warning(
                "AI call failed: %s %s/%s %s after %.0f ms",
                feature,
                provider,
                model,
                call.outcome,
                call.ms,
            )


def record_refused(feature: str, kind: str, provider: str, model: str) -> None:
    """A call we held back ourselves because the free-tier allowance is used up."""
    if _active is not None:
        call = AiCall(feature, kind, provider, model, request_id=current_request_id())
        call.outcome = "held_back"
        _active.add_ai_call(call)


def percentile(values: list[float], share: float) -> float | None:
    """Nearest-rank percentile; None without data."""
    if not values:
        return None
    ordered = sorted(values)
    return ordered[max(0, math.ceil(len(ordered) * share) - 1)]

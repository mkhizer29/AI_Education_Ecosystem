"""Operations contracts (S07, FYP-64): system status, latency, AI usage, jobs and alerts.

Owner: Khizer. Aggregates only: no names, IDs of people, content, prompts or keys.
"""

from typing import Literal

from pydantic import Field

from app.contracts.common import ContractModel, UtcDateTime

Level = Literal["ok", "warning", "critical"]

AlertCode = Literal[
    "database_unreachable",
    "storage_unavailable",
    "low_disk_space",
    "server_errors",
    "slow_responses",
    "ai_failures",
    "ai_auth_failed",
    "ai_budget",
    "stuck_jobs",
    "failed_jobs",
]


class Alert(ContractModel):
    code: AlertCode
    level: Literal["warning", "critical"]
    message: str
    action: str = Field(description="What to do about it.")


class ComponentStatus(ContractModel):
    name: Literal["database", "storage", "llm", "speech_to_text", "ffmpeg"]
    level: Level
    detail: str


class RouteLatency(ContractModel):
    method: str
    route: str
    requests: int = Field(ge=0)
    server_errors: int = Field(ge=0)
    median_ms: float
    p95_ms: float


class RequestStats(ContractModel):
    """Since the server started, at most the last `window_minutes`."""

    window_minutes: int
    requests: int = Field(ge=0)
    server_errors: int = Field(ge=0)
    client_errors: int = Field(ge=0)
    median_ms: float | None
    p95_ms: float | None
    slowest_routes: list[RouteLatency]


class AiUsage(ContractModel):
    calls: int = Field(ge=0)
    failed: int = Field(ge=0, description="Provider errors and unusable output.")
    held_back: int = Field(ge=0, description="Not sent, to stay inside the free tier.")
    prompt_tokens: int = Field(ge=0)
    completion_tokens: int = Field(ge=0)
    audio_seconds: float = Field(ge=0)
    estimated_cost_usd: float = Field(ge=0, description="From the AI_PRICE_* settings (0 = free).")


class AiDay(AiUsage):
    date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$", description="UTC day.")


class AiFeature(AiUsage):
    feature: str
    median_ms: float | None
    p95_ms: float | None


class AiStats(ContractModel):
    today: AiUsage
    days: list[AiDay] = Field(description="The last 7 days, oldest first, including empty ones.")
    features: list[AiFeature] = Field(description="Last 7 days, most calls first.")
    outcomes: dict[str, int] = Field(description="Last 7 days: how calls ended.")
    tokens_per_minute_limit: int
    tokens_last_minute: int = Field(ge=0)
    priced: bool = Field(description="False: prices are 0, so cost is shown as free.")


class JobStats(ContractModel):
    kind: Literal["recordings", "documents", "transcript_views", "coverage"]
    active: int = Field(ge=0)
    stuck: int = Field(ge=0, description="Active without progress for over 30 minutes.")
    failed_24h: int = Field(ge=0)
    failure_codes: dict[str, int] = Field(description="Reasons for failures in the last 24 hours.")


class OpsStatus(ContractModel):
    level: Level
    version: str
    environment: str
    started_at: UtcDateTime
    generated_at: UtcDateTime
    components: list[ComponentStatus]
    alerts: list[Alert] = Field(description="Most serious first.")
    requests: RequestStats
    ai: AiStats
    jobs: list[JobStats]

"""System status, AI usage and alerts (S07). Reads aggregates only."""

import logging
import queue
import shutil
import threading
import time
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable
from datetime import UTC, datetime, timedelta

from sqlalchemy import Engine, delete, select
from sqlalchemy.orm import Session

from app import __version__
from app.contracts.ops import (
    AiDay,
    AiFeature,
    AiStats,
    AiUsage,
    Alert,
    ComponentStatus,
    JobStats,
    OpsStatus,
    RequestStats,
    RouteLatency,
)
from app.core.ai import ai_status
from app.core.config import Settings
from app.core.telemetry import AiCall, RequestRecord, Telemetry, percentile
from app.db.base import new_id, utcnow
from app.db.models import (
    AiCallRow,
    LessonCoverageRow,
    LibraryDocumentRow,
    RecordingRow,
    TranscriptViewRow,
)
from app.db.session import database_ok
from app.domains.teacher import media

logger = logging.getLogger("app.ops")

WINDOW_MINUTES = 60
SLOWEST_ROUTES = 8
MIN_REQUESTS_FOR_RATES = 20
SERVER_ERROR_SHARE = 0.02
SLOW_P95_MS = 3_000
# Waiting for an AI provider or receiving a large file is expected to be slow.
SLOW_BY_NATURE = ("/questions", "/messages", "/sessions", "/generate", "/recordings", "/documents")
MIN_AI_CALLS_FOR_RATES = 5
AI_FAILURE_SHARE = 0.3
AI_BUDGET_SHARE = 0.9
STUCK_AFTER = timedelta(minutes=30)
FAILED_JOBS_ALERT = 3
LOW_DISK_BYTES = 1024**3
RETENTION = timedelta(days=30)
DAYS = 7
ALERT_INTERVAL_S = 60


# --- Storing AI calls ------------------------------------------------------------------------


class AiCallWriter:
    """Stores AI call records from a background thread, so calls never wait for the database."""

    def __init__(self, session_factory: Callable[[], Session]) -> None:
        self._session_factory = session_factory
        self._queue: queue.Queue[AiCall | None] = queue.Queue(maxsize=2_000)
        self._thread = threading.Thread(target=self._run, name="ai-call-writer", daemon=True)

    def start(self) -> None:
        self._thread.start()

    def add(self, call: AiCall) -> None:
        try:
            self._queue.put_nowait(call)
        except queue.Full:
            logger.warning("AI call record dropped: the queue is full")

    def stop(self) -> None:
        self._queue.put(None)
        self._thread.join(10)

    def _run(self) -> None:
        while True:
            call = self._queue.get()
            if call is None:
                return
            for attempt in range(3):
                try:
                    with self._session_factory() as db:
                        db.add(_row(call))
                        db.commit()
                    break
                except Exception:
                    if attempt == 2:
                        logger.warning("AI call record lost", exc_info=True)
                    time.sleep(0.2 * (attempt + 1))


def _row(call: AiCall) -> AiCallRow:
    return AiCallRow(
        id=new_id("ai"),
        at=datetime.fromtimestamp(call.at, UTC),
        request_id=call.request_id,
        feature=call.feature[:60],
        kind=call.kind,
        provider=call.provider[:40],
        model=call.model[:100],
        outcome=call.outcome,
        duration_ms=round(call.ms),
        prompt_tokens=call.prompt_tokens,
        completion_tokens=call.completion_tokens,
        audio_seconds=call.audio_seconds,
    )


def delete_old_calls(session_factory: Callable[[], Session]) -> None:
    with session_factory() as db:
        db.execute(delete(AiCallRow).where(AiCallRow.at < utcnow() - RETENTION))
        db.commit()


# --- AI usage --------------------------------------------------------------------------------


def _usage(rows: list[AiCallRow], settings: Settings) -> dict:
    prompt = sum(r.prompt_tokens for r in rows)
    completion = sum(r.completion_tokens for r in rows)
    audio = sum(r.audio_seconds for r in rows)
    cost = (
        prompt / 1e6 * settings.ai_price_prompt_per_million
        + completion / 1e6 * settings.ai_price_completion_per_million
        + audio / 3600 * settings.ai_price_audio_per_hour
    )
    held_back = sum(r.outcome == "held_back" for r in rows)
    return {
        "calls": len(rows) - held_back,
        "failed": sum(r.outcome not in ("ok", "held_back") for r in rows),
        "held_back": held_back,
        "prompt_tokens": prompt,
        "completion_tokens": completion,
        "audio_seconds": round(audio, 1),
        "estimated_cost_usd": round(cost, 4),
    }


def _utc(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def ai_stats(db: Session, settings: Settings, telemetry: Telemetry) -> AiStats:
    now = utcnow()
    first_day = (now - timedelta(days=DAYS - 1)).date()
    since = datetime.combine(first_day, datetime.min.time(), UTC)
    rows = list(db.scalars(select(AiCallRow).where(AiCallRow.at >= since)))
    by_day: dict[str, list[AiCallRow]] = defaultdict(list)
    by_feature: dict[str, list[AiCallRow]] = defaultdict(list)
    for r in rows:
        by_day[_utc(r.at).date().isoformat()].append(r)
        by_feature[r.feature].append(r)
    days = [(first_day + timedelta(days=i)).isoformat() for i in range(DAYS)]
    features = []
    for name, calls in by_feature.items():
        times = [float(r.duration_ms) for r in calls if r.outcome != "held_back"]
        features.append(
            AiFeature(
                feature=name,
                median_ms=percentile(times, 0.5),
                p95_ms=percentile(times, 0.95),
                **_usage(calls, settings),
            )
        )
    recent = telemetry.ai_calls_since(time.time() - 60)
    return AiStats(
        today=AiUsage(**_usage(by_day[now.date().isoformat()], settings)),
        days=[AiDay(date=d, **_usage(by_day[d], settings)) for d in days],
        features=sorted(features, key=lambda f: (-f.calls, f.feature)),
        outcomes=dict(Counter(r.outcome for r in rows).most_common()),
        tokens_per_minute_limit=settings.llm_tokens_per_minute,
        tokens_last_minute=sum(c.prompt_tokens + c.completion_tokens for c in recent),
        priced=any(
            (
                settings.ai_price_prompt_per_million,
                settings.ai_price_completion_per_million,
                settings.ai_price_audio_per_hour,
            )
        ),
    )


# --- Requests ----------------------------------------------------------------------------------


def _waits_for_others(route: str) -> bool:
    return any(part in route for part in SLOW_BY_NATURE)


def request_stats(records: list[RequestRecord]) -> RequestStats:
    by_route: dict[tuple[str, str], list[RequestRecord]] = defaultdict(list)
    for r in records:
        by_route[r.method, r.route].append(r)
    routes = []
    for (method, route), group in by_route.items():
        times = [r.ms for r in group]
        routes.append(
            RouteLatency(
                method=method,
                route=route,
                requests=len(group),
                server_errors=sum(r.status >= 500 for r in group),
                median_ms=round(percentile(times, 0.5) or 0, 1),
                p95_ms=round(percentile(times, 0.95) or 0, 1),
            )
        )
    routes.sort(key=lambda r: -r.p95_ms)
    times = [r.ms for r in records]
    median, p95 = percentile(times, 0.5), percentile(times, 0.95)
    return RequestStats(
        window_minutes=WINDOW_MINUTES,
        requests=len(records),
        server_errors=sum(r.status >= 500 for r in records),
        client_errors=sum(400 <= r.status < 500 for r in records),
        median_ms=None if median is None else round(median, 1),
        p95_ms=None if p95 is None else round(p95, 1),
        slowest_routes=routes[:SLOWEST_ROUTES],
    )


# --- Jobs --------------------------------------------------------------------------------------


def _job(kind: str, rows: Iterable, active: tuple[str, ...], now: datetime) -> JobStats:
    rows = list(rows)
    failed = [
        r for r in rows if r.status == "failed" and _utc(r.updated_at) >= now - timedelta(hours=24)
    ]
    running = [r for r in rows if r.status in active]
    return JobStats(
        kind=kind,
        active=len(running),
        stuck=sum(_utc(r.updated_at) < now - STUCK_AFTER for r in running),
        failed_24h=len(failed),
        failure_codes=dict(Counter(r.error_code or "unknown" for r in failed).most_common()),
    )


def job_stats(db: Session) -> list[JobStats]:
    now = utcnow()
    kinds = (
        ("recordings", RecordingRow, ("transcribing", "summarizing")),
        ("documents", LibraryDocumentRow, ("processing",)),
        ("transcript_views", TranscriptViewRow, ("generating",)),
        ("coverage", LessonCoverageRow, ("generating",)),
    )
    return [
        _job(
            kind,
            db.execute(
                select(table.status, table.error_code, table.updated_at).where(
                    table.status.in_([*active, "failed"])
                )
            ),
            active,
            now,
        )
        for kind, table, active in kinds
    ]


# --- Components and alerts ---------------------------------------------------------------------


def components(settings: Settings, database: bool) -> list[ComponentStatus]:
    ai = ai_status(settings)
    root = settings.resolved_file_storage_dir
    try:
        free = shutil.disk_usage(root).free
        storage = ComponentStatus(
            name="storage",
            level="ok" if free >= LOW_DISK_BYTES else "warning",
            detail=f"{free / 1024**3:.1f} GB free",
        )
    except OSError:
        storage = ComponentStatus(name="storage", level="critical", detail="Not available")

    def provider(name: str, status) -> ComponentStatus:
        return ComponentStatus(
            name=name,
            level="ok" if status.configured else "warning",
            detail=(status.provider or "configured") if status.configured else "Not configured",
        )

    ffmpeg = media.find_ffmpeg(settings) is not None
    return [
        ComponentStatus(
            name="database",
            level="ok" if database else "critical",
            detail="Responding" if database else "Not responding",
        ),
        storage,
        provider("llm", ai.llm),
        provider("speech_to_text", ai.speech_to_text),
        ComponentStatus(
            name="ffmpeg",
            level="ok" if ffmpeg else "warning",
            detail="Found" if ffmpeg else "Not found",
        ),
    ]


def find_alerts(
    parts: list[ComponentStatus],
    records: list[RequestRecord],
    ai_calls: list[AiCall],
    jobs: list[JobStats],
    tokens_per_minute: int,
    tokens_last_minute: int,
) -> list[Alert]:
    alerts: list[Alert] = []

    def alert(code: str, level: str, message: str, action: str) -> None:
        alerts.append(Alert(code=code, level=level, message=message, action=action))

    for part in parts:
        if part.name == "database" and part.level == "critical":
            alert(
                "database_unreachable",
                "critical",
                "The database isn't responding.",
                "Check DATABASE_URL and that the database file can be read and written.",
            )
        if part.name == "storage" and part.level == "critical":
            alert(
                "storage_unavailable",
                "critical",
                "The upload folder isn't available.",
                "Check FILE_STORAGE_DIR and its permissions.",
            )
        elif part.name == "storage" and part.level == "warning":
            alert(
                "low_disk_space",
                "warning",
                f"Little disk space left for uploads ({part.detail}).",
                "Free some disk space or move FILE_STORAGE_DIR.",
            )

    errors = sum(r.status == 500 for r in records)
    if errors and len(records) >= MIN_REQUESTS_FOR_RATES:
        share = errors / len(records)
        if share >= SERVER_ERROR_SHARE:
            alert(
                "server_errors",
                "critical",
                f"{errors} of the last {len(records)} requests failed unexpectedly.",
                "Find 'Unhandled error' in the backend log; the request ID is on each line.",
            )
    quick = [r.ms for r in records if not _waits_for_others(r.route)]
    p95 = percentile(quick, 0.95)
    if p95 is not None and len(quick) >= MIN_REQUESTS_FOR_RATES and p95 > SLOW_P95_MS:
        alert(
            "slow_responses",
            "warning",
            f"The slowest 5% of ordinary requests take over {p95 / 1000:.1f} seconds.",
            "See the slowest routes below; check for other heavy programs on the server.",
        )

    sent = [c for c in ai_calls if c.outcome != "held_back"]
    if any(c.outcome == "auth" for c in sent):
        alert(
            "ai_auth_failed",
            "critical",
            "The AI provider rejected the API key.",
            "Check LLM_API_KEY and STT_API_KEY in .env, then restart the backend.",
        )
    failed = [c for c in sent if c.outcome not in ("ok", "auth")]
    if len(sent) >= MIN_AI_CALLS_FOR_RATES and len(failed) / len(sent) >= AI_FAILURE_SHARE:
        common = Counter(c.outcome for c in failed).most_common(1)[0][0].replace("_", " ")
        alert(
            "ai_failures",
            "warning",
            f"{len(failed)} of the last {len(sent)} AI calls failed (mostly: {common}).",
            "Wait a minute and try again. If it continues, check the provider's status page.",
        )
    if tokens_per_minute and tokens_last_minute >= AI_BUDGET_SHARE * tokens_per_minute:
        alert(
            "ai_budget",
            "warning",
            "The free AI allowance for this minute is almost used up.",
            "Wait a minute before asking the AI again.",
        )

    stuck = {j.kind: j.stuck for j in jobs if j.stuck}
    if stuck:
        alert(
            "stuck_jobs",
            "warning",
            f"{sum(stuck.values())} background job(s) made no progress for 30 minutes "
            f"({', '.join(stuck)}).",
            "Restart the backend: interrupted jobs are marked failed and can be retried.",
        )
    failures = sum(j.failed_24h for j in jobs)
    if failures >= FAILED_JOBS_ALERT:
        alert(
            "failed_jobs",
            "warning",
            f"{failures} background jobs failed in the last 24 hours.",
            "Open the items and use Retry; the reason is shown on each one.",
        )
    return sorted(alerts, key=lambda a: a.level != "critical")


# --- Status ------------------------------------------------------------------------------------


def status(
    engine: Engine,
    session_factory: Callable[[], Session],
    settings: Settings,
    telemetry: Telemetry,
) -> OpsStatus:
    """Never fails: an unreachable database is reported as such."""
    since = time.time() - WINDOW_MINUTES * 60
    records = telemetry.requests_since(since)
    parts = components(settings, database_ok(engine))
    jobs: list[JobStats] = []
    ai: AiStats | None = None
    if parts[0].level == "ok":
        try:
            with session_factory() as db:
                jobs = job_stats(db)
                ai = ai_stats(db, settings, telemetry)
        except Exception:
            logger.exception("Could not read operations data")
            parts[0] = ComponentStatus(
                name="database", level="critical", detail="Could not be read"
            )
    if ai is None:
        empty = _usage([], settings)
        ai = AiStats(
            today=AiUsage(**empty),
            days=[],
            features=[],
            outcomes={},
            tokens_per_minute_limit=settings.llm_tokens_per_minute,
            tokens_last_minute=0,
            priced=False,
        )
    alerts = find_alerts(
        parts,
        records,
        telemetry.ai_calls_since(since),
        jobs,
        ai.tokens_per_minute_limit,
        ai.tokens_last_minute,
    )
    levels = {a.level for a in alerts}
    return OpsStatus(
        level="critical" if "critical" in levels else "warning" if levels else "ok",
        version=__version__,
        environment=settings.app_env,
        started_at=datetime.fromtimestamp(telemetry.started_at, UTC),
        generated_at=utcnow(),
        components=parts,
        alerts=alerts,
        requests=request_stats(records),
        ai=ai,
        jobs=jobs,
    )


class AlertLogger:
    """Logs each alert once when it starts and once when it ends."""

    def __init__(self) -> None:
        self._active: dict[str, str] = {}

    def update(self, alerts: list[Alert]) -> None:
        now = {a.code: a for a in alerts}
        for code, a in now.items():
            if code not in self._active:
                level = logging.ERROR if a.level == "critical" else logging.WARNING
                logger.log(level, "ALERT %s: %s %s", code, a.message, a.action)
        for code in self._active.keys() - now.keys():
            logger.info("ALERT ENDED %s", code)
        self._active = {code: a.message for code, a in now.items()}

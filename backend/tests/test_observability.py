"""S07 — tracing, timings, AI usage records, system status and alerts."""

import logging
import time
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace

import groq
import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.exc import OperationalError

from app.api.deps import get_db
from app.contracts.ops import ComponentStatus, JobStats
from app.core import telemetry as tele
from app.core.config import Settings
from app.core.telemetry import AiCall, RequestRecord, Telemetry
from app.db.base import utcnow
from app.db.models import AiCallRow, LessonCoverageRow, LibraryDocumentRow, RecordingRow
from app.domains.ops import service as ops
from app.domains.teacher.providers import GroqJsonLLM, GroqSpeechToText, Pacer, ProviderError
from app.main import create_app
from tests.conftest import make_settings

STATUS = "/api/v1/ops/status"
HEADER = "X-Request-ID"


def status(client: TestClient, **kw) -> dict:
    response = client.get(STATUS, **kw)
    assert response.status_code == 200, response.text
    return response.json()


def stored_calls(client: TestClient, expected: int) -> list[AiCallRow]:
    """AI records are written by a background thread: wait for them."""
    for _ in range(100):
        with client.app.state.session_factory() as db:
            rows = list(db.scalars(select(AiCallRow).order_by(AiCallRow.at)))
        if len(rows) >= expected:
            return rows
        time.sleep(0.05)
    raise AssertionError(f"{len(rows)} AI call records stored, expected {expected}")


# --- Request tracing ---------------------------------------------------------------------------


def test_every_response_has_a_request_id(client: TestClient) -> None:
    first, second = (client.get("/api/v1/health").headers[HEADER] for _ in range(2))
    assert first != second and len(first) == 16
    for response in (
        client.get("/api/v1/nowhere"),
        client.get("/api/v1/teacher/recordings/rec_none"),
        client.post("/api/v1/assignments", json={}),
    ):
        assert response.headers[HEADER]


def test_a_safe_request_id_is_kept_and_an_unsafe_one_is_replaced(client: TestClient) -> None:
    sent = {
        "safe": "trace-1234-abcd",
        "short": "abc",
        "unsafe": "x" * 65,
        "chars": "bad id!<script>",
    }
    got = {
        k: client.get("/api/v1/health", headers={HEADER: v}).headers[HEADER]
        for k, v in sent.items()
    }
    assert got["safe"] == sent["safe"]
    for key in ("short", "unsafe", "chars"):
        assert got[key] != sent[key]


def test_log_lines_carry_the_request_id(client: TestClient, caplog) -> None:
    with caplog.at_level(logging.INFO, logger="app"):
        client.get("/api/v1/health", headers={HEADER: "trace-log-0001"})
    [line] = [r for r in caplog.records if r.name == "app" and "/health" in r.getMessage()]
    assert line.request_id == "trace-log-0001"


def test_queries_are_never_logged_and_paths_cannot_forge_lines(client: TestClient, caplog) -> None:
    with caplog.at_level(logging.INFO, logger="app"):
        client.get("/api/v1/teacher/library/items?teacher_id=tch_demo_khan&q=private-words")
        client.get("/api/v1/x%0AERROR forged line")
    text = "\n".join(r.getMessage() for r in caplog.records if r.name == "app")
    assert "private-words" not in text
    assert "\nERROR forged" not in text


def test_background_jobs_keep_the_request_id(client: TestClient, caplog) -> None:
    with caplog.at_level(logging.INFO, logger="app.teacher.library"):
        client.post(
            "/api/v1/teacher/library/documents",
            data={"teacher_id": "tch_demo_khan", "title": "Notes"},
            files={"file": ("a.txt", b"some words about elimination", "text/plain")},
            headers={HEADER: "trace-job-0001"},
        )
    processed = [r for r in caplog.records if r.getMessage().startswith("Processed doc_")]
    assert [r.request_id for r in processed] == ["trace-job-0001"]


# --- Failures ----------------------------------------------------------------------------------


def broken(client: TestClient, exc: Exception):
    def fail():
        raise exc
        yield

    client.app.dependency_overrides[get_db] = fail
    try:
        return client.get("/api/v1/teacher/recordings", headers={"Origin": "http://localhost:3000"})
    finally:
        client.app.dependency_overrides.clear()


def test_unexpected_errors_are_safe_traceable_and_readable_by_the_browser(client, caplog) -> None:
    response = broken(client, RuntimeError("password=hunter2 in C:/private"))
    assert response.status_code == 500
    assert response.json() == {
        "error": {
            "code": "internal_error",
            "message": "An unexpected error occurred.",
            "details": None,
        }
    }
    # Without this header browsers hide the answer and show "can't reach the backend".
    assert response.headers["access-control-allow-origin"] == "http://localhost:3000"
    assert HEADER.lower() in response.headers["access-control-expose-headers"].lower()
    [line] = [r for r in caplog.records if "Unhandled error" in r.getMessage()]
    assert line.request_id == response.headers[HEADER]
    assert status(client)["requests"]["server_errors"] == 1


@pytest.mark.parametrize(
    ("message", "expected"), [("database is locked", 503), ("no such table: x", 500)]
)
def test_a_busy_database_asks_for_a_retry(client: TestClient, message, expected) -> None:
    response = broken(client, OperationalError("SELECT secret", {}, Exception(message)))
    assert response.status_code == expected
    assert "secret" not in response.text and message not in response.text
    if expected == 503:
        assert response.json()["error"]["details"] == {
            "reason": "database_busy",
            "retry_after_seconds": 2,
        }


# --- Request timings ---------------------------------------------------------------------------


def test_timings_group_by_route_template(client: TestClient) -> None:
    for i in range(3):
        client.get(f"/api/v1/teacher/recordings/rec_{i}")
    client.get("/wp-admin.php")
    routes = {r["route"]: r for r in status(client)["requests"]["slowest_routes"]}
    assert routes["/api/v1/teacher/recordings/{recording_id}"]["requests"] == 3
    assert routes["(no route)"]["requests"] == 1
    assert not any("rec_0" in route or "wp-admin" in route for route in routes)


def test_time_does_not_include_background_work(client: TestClient, monkeypatch) -> None:
    from app.domains.teacher import document_text

    real = document_text.extract

    def slow(path, fmt):
        time.sleep(0.6)
        return real(path, fmt)

    monkeypatch.setattr(document_text, "extract", slow)
    client.post(
        "/api/v1/teacher/library/documents",
        data={"teacher_id": "tch_demo_khan", "title": "Notes"},
        files={"file": ("a.txt", b"some words about elimination", "text/plain")},
    )
    [route] = [
        r
        for r in status(client)["requests"]["slowest_routes"]
        if r["route"].endswith("/library/documents")
    ]
    assert route["p95_ms"] < 500


def test_percentiles() -> None:
    assert tele.percentile([], 0.95) is None
    assert tele.percentile([5], 0.95) == 5
    values = [float(i) for i in range(1, 101)]
    assert (tele.percentile(values, 0.5), tele.percentile(values, 0.95)) == (50, 95)


def test_recent_requests_are_bounded() -> None:
    t = Telemetry()
    for _ in range(tele.MAX_RECENT_REQUESTS + 10):
        t.add_request(RequestRecord(time.time(), "GET", "/x", 200, 1))
    assert len(t.requests_since(0)) == tele.MAX_RECENT_REQUESTS


# --- AI usage records --------------------------------------------------------------------------


class FakeGroq:
    """Stands in for the Groq SDK client: answers or raises."""

    def __init__(self, result):
        self.result = result
        self.chat = SimpleNamespace(completions=self)
        self.audio = SimpleNamespace(transcriptions=self)

    def create(self, **_):
        if isinstance(self.result, Exception):
            raise self.result
        return self.result


def answer(prompt=100, completion=20):
    return SimpleNamespace(
        choices=[SimpleNamespace(finish_reason="stop", message=SimpleNamespace(content="{}"))],
        usage=SimpleNamespace(prompt_tokens=prompt, completion_tokens=completion),
    )


def groq_error(kind: str, code: int, body=None) -> Exception:
    response = httpx.Response(code, request=httpx.Request("POST", "https://api.groq.com"))
    return getattr(groq, kind)("gsk_secret_key leaked text", response=response, body=body)


def ask(result, pacer=None, feature="teacher_answer") -> None:
    llm = GroqJsonLLM(api_key="k", model="m", client=FakeGroq(result), pacer=pacer, max_wait=0)
    llm.complete_json(
        system="s", user="private question", schema_name=feature, schema={}, max_output_tokens=10
    )


def test_ai_calls_are_stored_with_tokens_and_the_request_id(client: TestClient) -> None:
    with tele.request_context("trace-ai-0001"):
        ask(answer())
    [row] = stored_calls(client, 1)
    assert (row.feature, row.kind, row.provider, row.model) == (
        "teacher_answer",
        "llm",
        "groq",
        "m",
    )
    assert (row.prompt_tokens, row.completion_tokens, row.outcome) == (100, 20, "ok")
    assert row.request_id == "trace-ai-0001"
    assert "private question" not in str(vars(row))


@pytest.mark.parametrize(
    ("error", "outcome"),
    [
        (groq_error("RateLimitError", 429), "rate_limited"),
        (groq_error("AuthenticationError", 401), "auth"),
        (groq_error("InternalServerError", 500), "error"),
        (groq.APITimeoutError(httpx.Request("POST", "https://x")), "timeout"),
        (groq.APIConnectionError(request=httpx.Request("POST", "https://x")), "unreachable"),
        (
            groq_error("BadRequestError", 400, {"error": {"code": "json_validate_failed"}}),
            "bad_output",
        ),
    ],
)
def test_failed_calls_are_stored_without_details(client, caplog, error, outcome) -> None:
    with pytest.raises(ProviderError):
        ask(error)
    [row] = stored_calls(client, 1)
    assert row.outcome == outcome
    assert "gsk_secret_key" not in caplog.text + str(vars(row))


def test_calls_held_back_for_the_free_tier_are_counted_separately(client: TestClient) -> None:
    pacer = Pacer(1, 10_000)
    ask(answer(), pacer)
    with pytest.raises(ProviderError):
        ask(answer(), pacer)
    assert sorted(r.outcome for r in stored_calls(client, 2)) == ["held_back", "ok"]
    today = status(client)["ai"]["today"]
    assert (today["calls"], today["failed"], today["held_back"]) == (1, 0, 1)


def test_transcription_records_audio_length(client: TestClient, tmp_path: Path) -> None:
    audio = tmp_path / "a.flac"
    audio.write_bytes(b"x")
    stt = GroqSpeechToText(
        api_key="k", model="whisper", client=FakeGroq({"text": "", "segments": []})
    )
    stt.transcribe(audio, duration_seconds=90, language=None)
    [row] = stored_calls(client, 1)
    assert (row.feature, row.kind, row.audio_seconds) == ("transcription", "stt", 90)


def test_the_student_tutor_is_recorded_too(client: TestClient) -> None:
    from app.domains.instructor.llm import GroqTeachingModel

    model = GroqTeachingModel(
        "k",
        "tutor-model",
        tokens_per_minute=None,
        requests_per_minute=100,
        client=FakeGroq(answer(7, 3)),
    )
    model.generate(system="s", messages=[{"role": "user", "content": "hi"}])
    [row] = stored_calls(client, 1)
    assert (row.feature, row.prompt_tokens, row.completion_tokens) == ("student_tutor", 7, 3)


def test_recording_can_never_break_an_ai_call(client: TestClient) -> None:
    def explode(_):
        raise RuntimeError("sink broken")

    client.app.state.telemetry.sink = explode
    ask(answer())  # no exception
    tele.activate(None)
    ask(answer())  # nothing is running: still fine
    assert AiCall("f", "llm", "p", "m").prompt_tokens == 0
    call = AiCall("f", "llm", "p", "m")
    call.usage(object())  # a provider without usage numbers
    assert (call.prompt_tokens, call.completion_tokens) == (0, 0)


def test_usage_survives_a_restart_and_old_records_are_deleted(settings: Settings) -> None:
    with TestClient(create_app(settings)) as client:
        ask(answer())
        stored_calls(client, 1)
        with client.app.state.session_factory() as db:
            row = db.scalars(select(AiCallRow)).one()
            db.add(
                AiCallRow(
                    **{
                        c: getattr(row, c)
                        for c in row.__table__.columns.keys()
                        if c not in ("id", "at")
                    },
                    id="ai_old",
                    at=utcnow() - timedelta(days=31),
                )
            )
            db.commit()
    with TestClient(create_app(settings)) as client:
        assert status(client)["ai"]["today"]["calls"] == 1
        assert len(stored_calls(client, 1)) == 1


def test_records_are_written_before_shutdown(settings: Settings) -> None:
    with TestClient(create_app(settings)):
        for _ in range(5):
            ask(answer())
    with TestClient(create_app(settings)) as client:
        assert len(stored_calls(client, 5)) == 5


def test_usage_by_day_and_feature_with_cost(tmp_path: Path) -> None:
    settings = make_settings(
        tmp_path, ai_price_prompt_per_million=1, ai_price_completion_per_million=2
    )
    with TestClient(create_app(settings)) as client:
        ask(answer(1_000_000, 500_000))
        ask(answer(10, 10), feature="library_answer")
        ask(answer(10, 10), feature="library_answer")
        stored_calls(client, 3)
        ai = status(client)["ai"]
    assert ai["priced"] is True
    assert ai["today"]["estimated_cost_usd"] == 2.0001
    assert [d["calls"] for d in ai["days"]] == [0, 0, 0, 0, 0, 0, 3]
    assert ai["days"][-1]["date"] == utcnow().date().isoformat()
    assert [(f["feature"], f["calls"]) for f in ai["features"]] == [
        ("library_answer", 2),
        ("teacher_answer", 1),
    ]
    assert ai["outcomes"] == {"ok": 3}


def test_the_free_tier_costs_nothing(client: TestClient) -> None:
    ask(answer(1_000_000, 1_000_000))
    stored_calls(client, 1)
    ai = status(client)["ai"]
    assert (ai["priced"], ai["today"]["estimated_cost_usd"]) == (False, 0)
    assert ai["tokens_last_minute"] == 2_000_000


# --- Status and access -------------------------------------------------------------------------


def test_status_of_a_fresh_system(client: TestClient) -> None:
    body = status(client)
    assert body["alerts"] == [] and body["level"] == "ok"
    levels = {c["name"]: c["level"] for c in body["components"]}
    assert levels["database"] == "ok" and levels["storage"] == "ok"
    assert levels["llm"] == "warning"  # no key in tests: shown, but not an alert
    assert {j["kind"] for j in body["jobs"]} == {
        "recordings",
        "documents",
        "transcript_views",
        "coverage",
    }


def test_status_contains_no_personal_data_or_secrets(tmp_path: Path) -> None:
    settings = make_settings(
        tmp_path, llm_provider="groq", llm_api_key="gsk_top_secret", ops_token="t"
    )
    with TestClient(create_app(settings)) as client:
        client.get("/api/v1/students/stu_demo_ali/attempts")
        text = client.get(STATUS).text
    for private in ("stu_demo", "tch_demo", "Ali", "gsk_top_secret", str(tmp_path)):
        assert private not in text


def test_production_needs_the_token(tmp_path: Path) -> None:
    with_token = make_settings(tmp_path / "a", app_env="production", ops_token="secret-token")
    with TestClient(create_app(with_token)) as client:
        assert client.get(STATUS).status_code == 404
        assert client.get(STATUS, headers={"X-Ops-Token": "wrong"}).status_code == 404
        assert client.get(STATUS, headers={"X-Ops-Token": "secret-token"}).status_code == 200
        assert client.get("/api/v1/dev/identities").status_code == 404
    without = make_settings(tmp_path / "b", app_env="production")
    with TestClient(create_app(without)) as client:
        assert client.get(STATUS, headers={"X-Ops-Token": ""}).status_code == 404


def test_status_still_answers_when_the_database_does_not(client: TestClient, monkeypatch) -> None:
    monkeypatch.setattr(ops, "database_ok", lambda _: False)
    body = status(client)
    assert body["level"] == "critical"
    assert [a["code"] for a in body["alerts"]] == ["database_unreachable"]
    monkeypatch.setattr(ops, "database_ok", lambda _: True)
    monkeypatch.setattr(ops, "job_stats", lambda _: 1 / 0)
    body = status(client)
    assert [a["code"] for a in body["alerts"]] == ["database_unreachable"]


def test_jobs_are_counted(client: TestClient) -> None:
    now = utcnow()
    with client.app.state.session_factory() as db:
        for i, (state, age, code) in enumerate(
            [
                ("transcribing", timedelta(minutes=5), None),
                ("summarizing", timedelta(minutes=45), None),
                ("failed", timedelta(hours=2), "transcription_failed"),
                ("failed", timedelta(hours=30), "transcription_failed"),
                ("ready", timedelta(minutes=1), None),
            ]
        ):
            db.add(
                RecordingRow(
                    id=f"rec_{i}", teacher_id="tch_demo_khan", class_id="cls_demo_grade10",
                    title="T", original_filename="a.mp3", content_type="audio/mpeg", size_bytes=1,
                    storage_path="recordings/a.mp3", status=state, error_code=code,
                    updated_at=now - age,
                )
            )  # fmt: skip
        db.flush()
        db.add(LessonCoverageRow(recording_id="rec_4", status="generating", updated_at=now))
        db.add(
            LibraryDocumentRow(
                id="doc_1", teacher_id="tch_demo_khan", category="notes", category_source="auto",
                title="D", original_filename="a.txt", format="txt", content_type="text/plain",
                size_bytes=1, storage_path="documents/a.txt", status="failed",
                error_code="no_text_found", updated_at=now,
            )
        )  # fmt: skip
        db.commit()
    body = status(client)
    jobs = {j["kind"]: j for j in body["jobs"]}
    assert (jobs["recordings"]["active"], jobs["recordings"]["stuck"]) == (2, 1)
    assert jobs["recordings"]["failure_codes"] == {"transcription_failed": 1}
    assert jobs["documents"]["failure_codes"] == {"no_text_found": 1}
    assert jobs["coverage"]["active"] == 1
    assert [a["code"] for a in body["alerts"]] == ["stuck_jobs"]


# --- Alert rules -------------------------------------------------------------------------------


def requests(n, status=200, ms=50.0, route="/api/v1/curriculum/topics/{topic_id}"):
    return [RequestRecord(time.time(), "GET", route, status, ms) for _ in range(n)]


def calls(**outcomes):
    out = []
    for outcome, n in outcomes.items():
        for _ in range(n):
            call = AiCall("f", "llm", "groq", "m")
            call.outcome = outcome
            out.append(call)
    return out


def part(name, level):
    return ComponentStatus(name=name, level=level, detail="1.0 GB free")


def job(**kw):
    values = {"active": 0, "stuck": 0, "failed_24h": 0, "failure_codes": {}, **kw}
    return JobStats(kind="recordings", **values)


@pytest.mark.parametrize(
    ("kwargs", "expected"),
    [
        ({}, []),
        ({"parts": [part("database", "critical")]}, ["database_unreachable"]),
        ({"parts": [part("storage", "critical")]}, ["storage_unavailable"]),
        ({"parts": [part("storage", "warning")]}, ["low_disk_space"]),
        ({"parts": [part("llm", "warning")]}, []),
        ({"records": requests(98) + requests(2, 500)}, ["server_errors"]),
        ({"records": requests(99) + requests(1, 500)}, []),
        ({"records": requests(5, 500)}, []),  # too few requests to judge
        ({"records": requests(90) + requests(10, 503)}, []),  # AI not configured, busy: handled
        ({"records": requests(90) + requests(10, 404)}, []),
        ({"records": requests(90) + requests(10, ms=4000)}, ["slow_responses"]),
        ({"records": requests(20) + requests(80, ms=9000, route="/x/questions")}, []),
        ({"ai": calls(ok=7, timeout=3)}, ["ai_failures"]),
        ({"ai": calls(ok=8, timeout=2)}, []),
        ({"ai": calls(timeout=4)}, []),  # too few calls to judge
        ({"ai": calls(ok=5, held_back=50)}, []),  # our own pacing is not a failure
        ({"ai": calls(auth=1)}, ["ai_auth_failed"]),
        ({"used": 6_300}, ["ai_budget"]),
        ({"used": 6_299}, []),
        ({"jobs": [job(stuck=1)]}, ["stuck_jobs"]),
        ({"jobs": [job(failed_24h=3)]}, ["failed_jobs"]),
        ({"jobs": [job(failed_24h=2)]}, []),
        (
            {"parts": [part("database", "critical")], "jobs": [job(stuck=1)]},
            ["database_unreachable", "stuck_jobs"],  # most serious first
        ),
    ],
)
def test_alert_rules(kwargs, expected) -> None:
    alerts = ops.find_alerts(
        kwargs.get("parts", []),
        kwargs.get("records", []),
        kwargs.get("ai", []),
        kwargs.get("jobs", []),
        7_000,
        kwargs.get("used", 0),
    )
    assert [a.code for a in alerts] == expected
    assert all(a.message and a.action for a in alerts)


def test_alerts_are_logged_once_when_they_start_and_end(caplog) -> None:
    log = ops.AlertLogger()
    [alert] = ops.find_alerts([part("database", "critical")], [], [], [], 0, 0)
    with caplog.at_level(logging.INFO, logger="app.ops"):
        for state in ([alert], [alert], [], [], [alert]):
            log.update(state)
    lines = [r.getMessage().split(":")[0] for r in caplog.records]
    assert lines == [
        "ALERT database_unreachable",
        "ALERT ENDED database_unreachable",
        "ALERT database_unreachable",
    ]
    assert caplog.records[0].levelno == logging.ERROR

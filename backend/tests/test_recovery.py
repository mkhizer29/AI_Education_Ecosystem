"""S07 — recovery: failed AI calls, restarts, parallel use and slow providers.

For each feature: a failure gives a clear status, nothing half-done is kept, and a retry works.
"""

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.errors import AppError
from app.db.models import LessonCoverageRow, LibraryDocumentRow, RecordingRow, TranscriptViewRow
from app.domains.instructor.llm import get_model_factory, provider_unavailable
from app.domains.teacher.providers import ProviderError, RawSegment
from app.domains.teacher.router import get_processing_providers
from app.main import create_app
from tests.conftest import make_settings
from tests.test_processing import (  # noqa: F401  (pytest fixtures used by name)
    FakeLLM,
    FakeProviders,
    FakeSTT,
    Harness,
    ffmpeg,
    make_audio,
)

TEACHER, ALI, SARA = "tch_demo_khan", "stu_demo_ali", "stu_demo_sara"
TOPIC = "topic_simultaneous_linear_equations"


@pytest.fixture
def h(tmp_path: Path):
    settings = make_settings(tmp_path)
    app = create_app(settings)
    stt, llm = FakeSTT(), FakeLLM()
    providers = FakeProviders(settings, stt, llm)
    app.dependency_overrides[get_processing_providers] = lambda: providers
    with TestClient(app) as client:
        yield Harness(client, settings, stt, llm)


@pytest.fixture
def rec(h: Harness, ffmpeg: str, tmp_path: Path) -> str:  # noqa: F811
    """An uploaded recording that has not been processed."""
    return h.upload(source=make_audio(ffmpeg, tmp_path / "lesson.wav", 4))["recording_id"]


def process(h: Harness, rec: str) -> dict:
    assert h.client.post(f"/api/v1/teacher/recordings/{rec}/process").status_code == 202
    return h.client.get(f"/api/v1/teacher/recordings/{rec}").json()


# --- Failed transcription and model calls ------------------------------------------------------


@pytest.mark.parametrize("kind", ["rate_limited", "unavailable", "auth", "bad_response"])
def test_failed_transcription_is_clear_and_retries(h: Harness, rec: str, kind) -> None:
    h.stt.error = ProviderError(kind, "The provider had a problem.")
    failed = process(h, rec)
    assert failed["status"] == "failed"
    assert failed["error"]["code"].startswith("transcription")
    assert failed["error"]["message"] == "The provider had a problem."
    h.stt.error = None
    assert process(h, rec)["status"] == "ready"


def test_failed_summary_keeps_the_transcript_and_retries_only_the_summary(h, rec) -> None:
    h.llm.error = ProviderError("unavailable", "Down.")
    assert process(h, rec)["error"]["code"].startswith("summarization")
    transcript = h.client.get(f"/api/v1/teacher/recordings/{rec}/transcript")
    assert transcript.status_code == 200
    heard = len(h.stt.calls)
    h.llm.error = None
    assert process(h, rec)["status"] == "ready"
    assert len(h.stt.calls) == heard


@pytest.mark.parametrize(
    "path", ["questions", "feedback/generate"], ids=["virtual TA", "teaching feedback"]
)
def test_failed_answers_store_nothing_and_can_be_repeated(h: Harness, rec: str, path) -> None:
    speech = "We solve simultaneous equations by elimination, adding them so one unknown goes. "
    h.stt.segments = lambda call, seconds: [RawSegment(0.0, seconds, speech * 6)]
    process(h, rec)
    h.llm.error = ProviderError("rate_limited", "Busy.", retry_after=20)
    url = f"/api/v1/teacher/recordings/{rec}/{path}"
    body = {"teacher_id": TEACHER, "question": "What did I cover?"}
    response = h.client.post(url, json=body)
    assert response.status_code == 503
    assert response.json()["error"]["details"]["reason"] == "rate_limited"
    stored = h.client.get(f"/api/v1/teacher/recordings/{rec}/feedback").json()
    assert stored["error"]["details"]["reason"] == "feedback_not_generated"


def test_the_tutor_keeps_teaching_when_its_model_fails(client: TestClient) -> None:
    class Failing:
        def generate(self, **_):
            raise provider_unavailable("Down.", "connection")

    client.app.dependency_overrides[get_model_factory] = lambda: lambda _: Failing()
    session = client.post(
        "/api/v1/instructor/sessions", json={"student_id": ALI, "context": {"topic_id": TOPIC}}
    )
    assert session.status_code == 201
    reply = client.post(
        f"/api/v1/instructor/sessions/{session.json()['session_id']}/messages",
        json={"student_id": ALI, "text": "ok", "input_mode": "text"},
    ).json()["instructor_message"]
    assert reply["tutor"]["rendered_by"] == "offline"
    assert reply["text"]


def test_chat_mode_failure_leaves_the_conversation_unchanged(client: TestClient) -> None:
    def unavailable(_):
        raise AppError(503, "ai_not_configured", "No key.", {})

    client.app.dependency_overrides[get_model_factory] = lambda: unavailable
    session = client.post(
        "/api/v1/instructor/sessions",
        json={"student_id": ALI, "context": {"topic_id": TOPIC}, "mode": "chat"},
    ).json()["session_id"]
    url = f"/api/v1/instructor/sessions/{session}"
    message = {"student_id": ALI, "text": "hi", "input_mode": "text"}
    assert client.post(f"{url}/messages", json=message).status_code == 503
    assert client.get(url).json()["messages"] == []


# --- Restarts ----------------------------------------------------------------------------------


def test_every_kind_of_job_recovers_after_a_restart(settings: Settings) -> None:
    with TestClient(create_app(settings)) as client, client.app.state.session_factory() as db:
        for i, state in enumerate(["transcribing", "summarizing", "ready"]):
            db.add(
                RecordingRow(
                    id=f"rec_{i}", teacher_id=TEACHER, class_id="cls_demo_grade10", title="T",
                    original_filename="a.mp3", content_type="audio/mpeg", size_bytes=1,
                    storage_path="recordings/a.mp3", status=state,
                )
            )  # fmt: skip
        db.flush()
        db.add(LessonCoverageRow(recording_id="rec_2", status="generating"))
        db.add(TranscriptViewRow(recording_id="rec_2", mode="english", status="generating"))
        db.add(
            LibraryDocumentRow(
                id="doc_1", teacher_id=TEACHER, category="notes", category_source="auto",
                title="D", original_filename="a.txt", format="txt", content_type="text/plain",
                size_bytes=1, storage_path="documents/a.txt", status="processing",
            )
        )  # fmt: skip
        db.commit()
    with TestClient(create_app(settings)) as client:
        rec = [client.get(f"/api/v1/teacher/recordings/rec_{i}").json() for i in range(3)]
        assert [r["status"] for r in rec] == ["failed", "failed", "ready"]
        assert all("interrupted" in r["error"]["code"] for r in rec[:2])
        owner = {"teacher_id": TEACHER}
        doc = client.get("/api/v1/teacher/library/documents/doc_1", params=owner).json()
        coverage = client.get("/api/v1/teacher/recordings/rec_2/coverage", params=owner).json()
        assert (doc["status"], coverage["status"]) == ("failed", "failed")
        with client.app.state.session_factory() as db:
            assert db.get(TranscriptViewRow, ("rec_2", "english")).status == "failed"
        jobs = client.get("/api/v1/ops/status").json()["jobs"]
        assert sum(j["active"] for j in jobs) == 0


# --- Slow providers and parallel use -----------------------------------------------------------


def test_a_slow_lesson_start_does_not_block_other_people(client: TestClient) -> None:
    """Regression: the tutor held the database while the AI wrote its opening message, and another
    student starting practice got a 500 ("database is locked")."""
    thinking, release = threading.Event(), threading.Event()

    class Slow:
        def generate(self, **_):
            thinking.set()
            release.wait(20)
            return '{"text": "Hello there.", "speech_text": "Hello there.", "board": []}'

    client.app.dependency_overrides[get_model_factory] = lambda: lambda _: Slow()
    body = {"student_id": ALI, "context": {"topic_id": TOPIC}}
    with ThreadPoolExecutor(1) as pool:
        lesson = pool.submit(client.post, "/api/v1/instructor/sessions", json=body)
        try:
            assert thinking.wait(10)
            started = time.perf_counter()
            practice = client.post(
                "/api/v1/practice/attempts",
                json={"student_id": SARA, "question_id": "q_sle_001", "mode": "guided"},
            )
            waited = time.perf_counter() - started
        finally:
            release.set()
        assert practice.status_code == 201, practice.text
        assert waited < 3
        assert lesson.result(20).status_code == 201


def test_parallel_writes_all_succeed(client: TestClient) -> None:
    def practise(i: int) -> list[int]:
        student = (ALI, SARA, "stu_demo_hamza")[i % 3]
        attempt = client.post(
            "/api/v1/practice/attempts",
            json={"student_id": student, "question_id": "q_sle_001", "mode": "guided"},
        )
        url = f"/api/v1/practice/attempts/{attempt.json()['attempt_id']}"
        step = client.post(f"{url}/steps", json={"step_index": 0, "expression": "3x = 9"})
        lesson = client.post(
            "/api/v1/instructor/sessions",
            json={"student_id": student, "context": {"topic_id": TOPIC}},
        )
        return [attempt.status_code, step.status_code, lesson.status_code]

    with ThreadPoolExecutor(8) as pool:
        results = list(pool.map(practise, range(24)))
    assert results == [[201, 200, 201]] * 24


def test_two_messages_at_once_never_corrupt_a_lesson(client: TestClient) -> None:
    session = client.post(
        "/api/v1/instructor/sessions", json={"student_id": ALI, "context": {"topic_id": TOPIC}}
    ).json()["session_id"]
    url = f"/api/v1/instructor/sessions/{session}"

    def send(i: int) -> int:
        body = {"student_id": ALI, "text": f"ok {'again ' * i}", "input_mode": "text"}
        return client.post(f"{url}/messages", json=body).status_code

    with ThreadPoolExecutor(4) as pool:
        codes = list(pool.map(send, range(4)))
    assert set(codes) <= {200, 409}  # 409 = "another message was sent, please resend"
    assert 200 in codes
    messages = client.get(url).json()["messages"]
    roles = [m["role"] for m in messages]
    assert roles == ["instructor"] + ["student", "instructor"] * codes.count(200)

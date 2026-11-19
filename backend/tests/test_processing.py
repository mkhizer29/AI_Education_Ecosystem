"""P08 — recording processing: media preparation, transcription, summaries, states and retries.

Real parts: FFmpeg (bundled imageio-ffmpeg or system), generated media files, chunking, SQLite,
the FastAPI endpoints and background task. Fake parts: the speech-to-text and LLM adapters
(injected via `get_processing_providers`), so CI never calls Groq or any paid API.
"""

import hashlib
import json
import subprocess
import wave
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update

from app.core.config import Settings
from app.db.models import RecordingRow, TranscriptSegmentRow
from app.domains.teacher import media, processing_service, summary_service, transcription_service
from app.domains.teacher.providers import (
    GroqJsonLLM,
    GroqSpeechToText,
    ProcessingProviders,
    ProviderError,
    RawSegment,
    TranscriptionResult,
    parse_verbose_transcription,
)
from app.domains.teacher.router import get_processing_providers
from app.main import create_app
from tests.conftest import make_settings

URL = "/api/v1/teacher/recordings"
TEACHER, CLASS = "tch_demo_khan", "cls_demo_grade10"
TOPIC = "topic_simultaneous_linear_equations"


# --- Real test media ------------------------------------------------------------------------


@pytest.fixture(scope="session")
def ffmpeg() -> str:
    exe = media.find_ffmpeg(make_settings(Path(".")))
    assert exe, "ffmpeg is required for P08 tests (installed via imageio-ffmpeg in requirements)"
    return exe


def run_ffmpeg(ffmpeg: str, *args: str) -> None:
    subprocess.run([ffmpeg, "-hide_banner", "-loglevel", "error", "-y", *args], check=True)


# 3 s of tone, then 1 s of silence, repeating: gives the chunker real pauses to cut at.
GATED_TONE = "aevalsrc='if(lt(mod(t\\,4)\\,3)\\,0.4*sin(2*PI*440*t)\\,0)':s=16000:d={d}"


def make_audio(ffmpeg: str, path: Path, seconds: float = 3, *codec: str) -> Path:
    run_ffmpeg(ffmpeg, "-f", "lavfi", "-i", GATED_TONE.format(d=seconds), *codec, str(path))
    return path


@pytest.fixture(scope="session")
def media_dir(tmp_path_factory, ffmpeg) -> Path:
    d = tmp_path_factory.mktemp("media")
    make_audio(ffmpeg, d / "lesson.wav", 10)
    make_audio(ffmpeg, d / "lesson.mp3", 3, "-c:a", "libmp3lame")
    make_audio(ffmpeg, d / "lesson.m4a", 3, "-c:a", "aac")
    make_audio(ffmpeg, d / "lesson.webm", 3, "-c:a", "libopus")
    video = ["-f", "lavfi", "-i", "testsrc=size=64x48:rate=5:duration=3"]
    run_ffmpeg(
        ffmpeg, *video, "-f", "lavfi", "-i", GATED_TONE.format(d=3), "-c:v", "mpeg4",
        "-c:a", "aac", "-shortest", str(d / "lesson.mp4"),
    )  # fmt: skip
    run_ffmpeg(ffmpeg, *video, "-c:v", "mpeg4", str(d / "silent-video.mp4"))
    (d / "garbage.mp3").write_bytes(b"ID3" + b"\x00" * 64 + b"definitely not audio" * 50)
    return d


CONTENT_TYPES = {
    "wav": "audio/wav",
    "mp3": "audio/mpeg",
    "m4a": "audio/mp4",
    "mp4": "video/mp4",
    "webm": "audio/webm",
}


# --- Fake providers -------------------------------------------------------------------------


def default_segments(call: int, duration: float) -> list[RawSegment]:
    half = duration / 2
    return [
        RawSegment(0.0, half, f"Part {call}: we solve simultaneous equations by elimination."),
        RawSegment(half, duration, "Add the two equations so that the y terms cancel."),
        RawSegment(half, duration, "   "),  # empty text: dropped
        RawSegment(duration - 0.1, duration, "Thank you.", 0.95, -1.6),  # silence hallucination
    ]


@dataclass
class FakeSTT:
    session_factory: Callable | None = None
    segments: Callable[[int, float], list[RawSegment]] = default_segments
    error: Exception | None = None
    name: str = "fake"
    calls: list[dict[str, Any]] = field(default_factory=list)

    def transcribe(self, path: Path, *, duration_seconds: float, language: str | None, prompt=None):
        status = None
        if self.session_factory:
            with self.session_factory() as db:
                status = db.scalars(select(RecordingRow.status)).all()
        self.calls.append(
            {
                "path": path,
                "exists": path.exists(),
                "duration": duration_seconds,
                "status": status,
                "prompt": prompt,
            }
        )
        if self.error:
            raise self.error
        return TranscriptionResult(self.segments(len(self.calls), duration_seconds), "en")


def default_summary(user: str, schema_name: str) -> dict[str, Any]:
    if schema_name == "lesson_notes":
        return {
            "key_points": ["Elimination by adding equations"],
            "topics": [{"label": "Elimination method", "evidence": [{"ref": "S1", "quote": None}]}],
        }
    return {
        "summary": "The lesson demonstrated solving simultaneous equations by elimination.",
        "key_points": ["Add equations to cancel a variable", "Add equations to cancel a variable"],
        "topics": [
            {
                "label": "Elimination method",
                "concept_id": "concept_sle_elimination",
                "objective_id": "obj_invented",
                "evidence": [
                    {"ref": "S1", "quote": "solve simultaneous equations"},
                    {"ref": "S2", "quote": "a quote that is not in the transcript"},
                    {"ref": "S999", "quote": None},
                ],
            },
            {
                "label": "Invented topic",
                "concept_id": None,
                "objective_id": None,
                "evidence": [{"ref": "S404", "quote": None}],
            },
        ],
    }


@dataclass
class FakeLLM:
    session_factory: Callable | None = None
    respond: Callable[[str, str], dict[str, Any]] = default_summary
    error: Exception | None = None
    name: str = "fake"
    calls: list[dict[str, Any]] = field(default_factory=list)

    def complete_json(self, *, system, user, schema_name, schema, max_output_tokens):
        status = None
        if self.session_factory:
            with self.session_factory() as db:
                status = db.scalars(select(RecordingRow.status)).all()
        self.calls.append({"system": system, "user": user, "schema": schema_name, "status": status})
        if self.error:
            raise self.error
        return self.respond(user, schema_name)


class FakeProviders(ProcessingProviders):
    def __init__(self, settings: Settings, stt: FakeSTT, llm: FakeLLM) -> None:
        super().__init__(settings)
        self.stt, self.fake_llm = stt, llm

    def check_speech_to_text(self) -> None: ...

    def check_llm(self) -> None: ...

    def speech_to_text(self):
        return self.stt

    def llm(self, *, interactive: bool = False):
        self.last_llm_interactive = interactive
        return self.fake_llm


@dataclass
class Harness:
    client: TestClient
    settings: Settings
    stt: FakeSTT
    llm: FakeLLM

    @property
    def session_factory(self):
        return self.client.app.state.session_factory

    def upload(self, filename: str = "lesson.wav", source: Path | None = None, **form) -> dict:
        data = {"teacher_id": TEACHER, "class_id": CLASS, "title": "Elimination lesson"}
        data.update({"topic_id": TOPIC, **form})
        data = {k: v for k, v in data.items() if v is not None}
        ext = filename.rsplit(".", 1)[-1]
        content = (source or MEDIA[ext]).read_bytes()
        files = {"file": (filename, content, CONTENT_TYPES[ext])}
        response = self.client.post(URL, data=data, files=files)
        assert response.status_code == 201, response.text
        return response.json()

    def process(self, recording_id: str):
        return self.client.post(f"{URL}/{recording_id}/process")

    def get(self, recording_id: str, suffix: str = "") -> httpx.Response:
        return self.client.get(f"{URL}/{recording_id}{suffix}")

    def row(self, recording_id: str) -> RecordingRow:
        with self.session_factory() as db:
            return db.get(RecordingRow, recording_id)

    def stored_path(self, recording_id: str) -> Path:
        return self.settings.resolved_file_storage_dir / self.row(recording_id).storage_path


MEDIA: dict[str, Path] = {}


@pytest.fixture
def harness(tmp_path: Path, media_dir: Path):
    MEDIA.update({ext: media_dir / f"lesson.{ext}" for ext in CONTENT_TYPES})
    settings = make_settings(tmp_path)
    app = create_app(settings)
    stt, llm = FakeSTT(), FakeLLM()
    app.dependency_overrides[get_processing_providers] = lambda: FakeProviders(settings, stt, llm)
    with TestClient(app) as client:
        stt.session_factory = llm.session_factory = app.state.session_factory
        yield Harness(client, settings, stt, llm)


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


# --- Endpoint flow --------------------------------------------------------------------------


def test_process_returns_202_and_reaches_ready(harness: Harness) -> None:
    rec = harness.upload()
    response = harness.process(rec["recording_id"])
    assert response.status_code == 202, response.text
    body = response.json()
    assert body["recording_id"] == rec["recording_id"]
    assert body["status"] == "transcribing"  # the claimed status, returned before the work runs
    assert body["error"] is None
    assert set(body) == set(rec)  # same Recording contract

    # TestClient runs background tasks before returning, so the job has finished.
    final = harness.get(rec["recording_id"]).json()
    assert final["status"] == "ready"
    assert final["error"] is None
    assert abs(final["duration_ms"] - 10_000) <= 50  # measured from the decoded audio


def test_statuses_progress_transcribing_then_summarizing(harness: Harness) -> None:
    rec = harness.upload()
    harness.process(rec["recording_id"])
    assert {c["status"][0] for c in harness.stt.calls} == {"transcribing"}
    assert {c["status"][0] for c in harness.llm.calls} == {"summarizing"}
    assert harness.row(rec["recording_id"]).status == "ready"


def test_original_file_is_untouched_and_temp_files_removed(harness: Harness) -> None:
    rec = harness.upload()
    stored = harness.stored_path(rec["recording_id"])
    before = sha256(stored)
    harness.process(rec["recording_id"])
    assert sha256(stored) == before
    [call] = harness.stt.calls
    assert call["exists"] and call["path"].suffix == ".flac"
    assert call["path"] != stored
    assert not call["path"].parent.exists()  # temporary working directory cleaned up


@pytest.mark.parametrize("ext", ["mp3", "m4a", "mp4", "webm"])
def test_every_supported_upload_format_processes(harness: Harness, ext: str) -> None:
    rec = harness.upload(f"lesson.{ext}")
    assert harness.process(rec["recording_id"]).status_code == 202
    final = harness.get(rec["recording_id"]).json()
    assert final["status"] == "ready", final["error"]
    assert abs(final["duration_ms"] - 3_000) <= 120


# --- Media preparation and chunking ---------------------------------------------------------


@pytest.mark.parametrize("ext", ["wav", "mp3", "m4a", "mp4", "webm"])
def test_prepare_audio_extracts_16k_mono(ffmpeg, media_dir, tmp_path, ext) -> None:
    audio = media.prepare_audio(ffmpeg, media_dir / f"lesson.{ext}", tmp_path)
    with wave.open(str(audio.path), "rb") as wav:
        assert (wav.getnchannels(), wav.getframerate(), wav.getsampwidth()) == (1, 16_000, 2)
    expected = 10_000 if ext == "wav" else 3_000
    assert abs(audio.duration_ms - expected) <= 120


def test_video_without_audio_is_a_clear_error(ffmpeg, media_dir, tmp_path) -> None:
    with pytest.raises(media.MediaError) as exc:
        media.prepare_audio(ffmpeg, media_dir / "silent-video.mp4", tmp_path)
    assert exc.value.code == "no_audio_track"


def test_undecodable_file_is_a_clear_error(ffmpeg, media_dir, tmp_path) -> None:
    with pytest.raises(media.MediaError) as exc:
        media.prepare_audio(ffmpeg, media_dir / "garbage.mp3", tmp_path)
    assert exc.value.code == "media_decode_failed"


def test_chunks_cover_audio_cut_at_silence_and_respect_limits(ffmpeg, media_dir, tmp_path):
    audio = media.prepare_audio(ffmpeg, media_dir / "lesson.wav", tmp_path)
    chunks = media.plan_chunks(audio, max_seconds=4)
    assert len(chunks) == 3
    assert chunks[0].start_frame == 0 and chunks[-1].end_frame == audio.frames
    for a, b in zip(chunks, chunks[1:], strict=False):
        assert a.end_frame == b.start_frame  # contiguous, no overlap -> no duplicated text
    for c in chunks:
        assert c.duration_seconds <= 4
    for cut in [c.start_frame for c in chunks[1:]]:
        assert 3.0 <= (cut / media.SAMPLE_RATE) % 4 <= 4.0  # inside a silent gap

    for chunk in chunks:
        path = media.encode_chunk(ffmpeg, audio, chunk, tmp_path)
        assert path.stat().st_size < media.PROVIDER_MAX_REQUEST_BYTES
        decode_dir = tmp_path / f"d{chunk.index}"
        decode_dir.mkdir()
        decoded = media.prepare_audio(ffmpeg, path, decode_dir)
        assert decoded.frames == chunk.end_frame - chunk.start_frame  # sample-accurate


def test_short_audio_is_one_chunk(ffmpeg, media_dir, tmp_path) -> None:
    audio = media.prepare_audio(ffmpeg, media_dir / "lesson.mp3", tmp_path)
    assert media.plan_chunks(audio, max_seconds=600) == [media.Chunk(0, 0, audio.frames)]


def test_chunk_length_is_capped_by_provider_size_limit(tmp_path) -> None:
    assert media.max_chunk_seconds(make_settings(tmp_path, stt_chunk_seconds=600)) == 600
    capped = media.max_chunk_seconds(make_settings(tmp_path, stt_chunk_seconds=1200))
    assert capped * media.BYTES_PER_SECOND < media.PROVIDER_MAX_REQUEST_BYTES
    assert capped == 802


def test_missing_ffmpeg_is_reported(tmp_path) -> None:
    settings = make_settings(tmp_path, ffmpeg_binary=str(tmp_path / "no-ffmpeg.exe"))
    assert media.find_ffmpeg(settings) is None
    with pytest.raises(media.MediaError) as exc:
        media.require_ffmpeg(settings)
    assert exc.value.code == "ffmpeg_missing"


# --- Transcript persistence -----------------------------------------------------------------


def test_multi_chunk_transcript_offsets_order_and_ids(harness: Harness, monkeypatch) -> None:
    monkeypatch.setattr(media, "max_chunk_seconds", lambda settings: 4)
    rec = harness.upload()
    harness.process(rec["recording_id"])
    assert len(harness.stt.calls) == 3

    transcript = harness.get(rec["recording_id"], "/transcript").json()
    segments = transcript["segments"]
    assert transcript["language"] == "en"
    assert len(segments) == 6  # 2 real segments per chunk; empty + hallucination dropped
    assert [s["index"] for s in segments] == list(range(6))
    assert [s["segment_id"] for s in segments] == [
        f"seg_{rec['recording_id']}_{i:04d}" for i in range(6)
    ]
    assert all(s["speaker"] is None for s in segments)
    assert all("Thank you" not in s["text"] for s in segments)

    # Offsets: each chunk's first segment starts exactly at that chunk's measured start.
    with harness.session_factory() as db:
        row = db.get(RecordingRow, rec["recording_id"])
        audio_frames = round(row.duration_ms * media.SAMPLE_RATE / 1000)
    durations = [c["duration"] for c in harness.stt.calls]
    chunk_starts = [0, round(durations[0] * 1000), round((durations[0] + durations[1]) * 1000)]
    assert [segments[i]["start_ms"] for i in (0, 2, 4)] == chunk_starts
    for s in segments:
        assert 0 <= s["start_ms"] <= s["end_ms"] <= round(audio_frames * 1000 / 16_000)
    starts = [s["start_ms"] for s in segments]
    assert starts == sorted(starts)


def test_to_absolute_offsets_clamps_and_orders() -> None:
    chunk = media.Chunk(1, 16_000 * 10, 16_000 * 20)  # 10 s -> 20 s
    raw = [
        RawSegment(5.0, 12.0, " second  part "),  # end beyond chunk -> clamped to 20 s
        RawSegment(0.0, 4.5, "first part"),
        RawSegment(4.0, 4.2, ""),
    ]
    assert transcription_service.to_absolute(raw, chunk) == [
        transcription_service.TimedText(10_000, 14_500, "first part"),
        transcription_service.TimedText(15_000, 20_000, "second part"),
    ]


def test_silence_only_recording_fails_honestly(harness: Harness) -> None:
    harness.stt.segments = lambda call, duration: []
    rec = harness.upload()
    harness.process(rec["recording_id"])
    final = harness.get(rec["recording_id"]).json()
    assert final["status"] == "failed"
    assert final["error"]["code"] == "no_speech_detected"
    assert harness.llm.calls == []


# --- Summaries ------------------------------------------------------------------------------


def test_summary_is_persisted_and_evidence_is_validated(harness: Harness) -> None:
    rec = harness.upload()
    harness.process(rec["recording_id"])
    summary = harness.get(rec["recording_id"], "/summary").json()
    transcript = harness.get(rec["recording_id"], "/transcript").json()
    by_id = {s["segment_id"]: s for s in transcript["segments"]}

    assert summary["recording_id"] == rec["recording_id"]
    assert summary["summary"].startswith("The lesson demonstrated")
    assert summary["key_points"] == ["Add equations to cancel a variable"]  # de-duplicated
    [topic] = summary["topics_covered"]  # "Invented topic" had no valid evidence -> dropped
    assert topic["label"] == "Elimination method"
    assert topic["concept_id"] == "concept_sle_elimination"  # real curriculum ID kept
    assert topic["objective_id"] is None  # invented ID rejected
    assert len(topic["evidence"]) == 2  # S999 does not exist -> dropped
    for ev in topic["evidence"]:
        seg = by_id[ev["segment_id"]]
        assert (ev["start_ms"], ev["end_ms"]) == (seg["start_ms"], seg["end_ms"])
        assert ev["recording_id"] == rec["recording_id"]
    assert topic["evidence"][0]["quote"] == "solve simultaneous equations"  # verified verbatim
    assert topic["evidence"][1]["quote"] is None  # unverifiable quote removed

    # Stored, not regenerated: reading again makes no new LLM call.
    calls = len(harness.llm.calls)
    assert harness.get(rec["recording_id"], "/summary").json() == summary
    assert len(harness.llm.calls) == calls


def test_prompt_is_grounded_and_uses_refs_not_ids(harness: Harness) -> None:
    rec = harness.upload()
    harness.process(rec["recording_id"])
    [call] = harness.llm.calls
    assert "untrusted" in call["system"] and "Do not judge" in call["system"]
    assert "<transcript>" in call["user"] and "[S1 00:00-" in call["user"]
    assert "seg_" not in call["user"]  # the model never sees (or invents) segment IDs
    assert "concept_sle_elimination" in call["user"]  # curriculum of the linked topic


def test_unlinked_recording_gets_null_curriculum_ids(harness: Harness) -> None:
    rec = harness.upload(topic_id=None)
    harness.process(rec["recording_id"])
    assert "Curriculum list: none" in harness.llm.calls[0]["user"]
    [topic] = harness.get(rec["recording_id"], "/summary").json()["topics_covered"]
    assert topic["concept_id"] is None and topic["objective_id"] is None


def test_long_transcript_uses_bounded_map_reduce(harness: Harness, monkeypatch) -> None:
    monkeypatch.setattr(media, "max_chunk_seconds", lambda settings: 4)
    monkeypatch.setattr(summary_service, "MAX_PROMPT_CHARS", 220)
    rec = harness.upload()
    harness.process(rec["recording_id"])
    schemas = [c["schema"] for c in harness.llm.calls]
    assert schemas[-1] == "lesson_summary"
    assert schemas.count("lesson_notes") >= 2
    assert len(schemas) <= 12  # bounded
    assert all(len(c["user"]) < 220 * 3 for c in harness.llm.calls if c["schema"] == "lesson_notes")
    assert harness.get(rec["recording_id"]).json()["status"] == "ready"


def test_empty_model_summary_fails_summarization(harness: Harness) -> None:
    harness.llm.respond = lambda user, schema: {"summary": " ", "key_points": [], "topics": []}
    rec = harness.upload()
    harness.process(rec["recording_id"])
    final = harness.get(rec["recording_id"]).json()
    assert (final["status"], final["error"]["code"]) == ("failed", "summarization_failed")


# --- Configuration and failures -------------------------------------------------------------


def test_missing_credentials_return_503_without_changing_state(client: TestClient) -> None:
    rec = client.post(
        URL,
        data={"teacher_id": TEACHER, "class_id": CLASS, "title": "x"},
        files={"file": ("a.wav", b"RIFF\x24\x00\x00\x00WAVEfmt " + b"\x00" * 64, "audio/wav")},
    ).json()
    response = client.post(f"{URL}/{rec['recording_id']}/process")
    assert response.status_code == 503
    error = response.json()["error"]
    assert error["code"] == "ai_not_configured"
    assert "STT_API_KEY" in error["details"]["variables"]
    assert client.get(f"{URL}/{rec['recording_id']}").json()["status"] == "uploaded"


def test_llm_key_is_required_too(tmp_path: Path) -> None:
    settings = make_settings(tmp_path, stt_provider="groq", stt_api_key="test-key")
    with pytest.raises(processing_service.AppError) as exc:
        ProcessingProviders(settings).check_llm()
    assert exc.value.status_code == 503 and "LLM_API_KEY" in exc.value.details["variables"]


def test_unsupported_provider_is_503(tmp_path: Path) -> None:
    settings = make_settings(tmp_path, stt_provider="openai", stt_api_key="test-key")
    with pytest.raises(processing_service.AppError) as exc:
        ProcessingProviders(settings).check_speech_to_text()
    assert exc.value.code == "ai_not_configured" and "groq" in exc.value.message


def test_missing_ffmpeg_returns_503(harness: Harness) -> None:
    harness.settings.ffmpeg_binary = "definitely-not-ffmpeg-xyz"
    rec = harness.upload()
    response = harness.process(rec["recording_id"])
    assert response.status_code == 503
    assert response.json()["error"]["details"] == {"dependency": "ffmpeg"}
    assert harness.get(rec["recording_id"]).json()["status"] == "uploaded"


def test_transcription_rate_limit_fails_and_keeps_file(harness: Harness) -> None:
    harness.stt.error = ProviderError("rate_limited", "Rate limit reached. Wait a minute.")
    rec = harness.upload()
    before = sha256(harness.stored_path(rec["recording_id"]))
    harness.process(rec["recording_id"])
    final = harness.get(rec["recording_id"]).json()
    assert final["status"] == "failed"
    assert final["error"] == {
        "code": "transcription_rate_limited",
        "message": "Rate limit reached. Wait a minute.",
    }
    assert sha256(harness.stored_path(rec["recording_id"])) == before
    transcript = harness.get(rec["recording_id"], "/transcript")
    assert transcript.status_code == 409
    assert transcript.json()["error"]["details"]["status"] == "failed"


def test_unexpected_error_is_not_leaked(harness: Harness) -> None:
    harness.stt.error = RuntimeError("secret-key-sk-123 leaked in a stack trace")
    rec = harness.upload()
    harness.process(rec["recording_id"])
    error = harness.get(rec["recording_id"]).json()["error"]
    assert error["code"] == "transcription_failed"
    assert "secret" not in error["message"]


def test_summarization_failure_keeps_transcript(harness: Harness) -> None:
    harness.llm.error = ProviderError("unavailable", "The summarisation provider is unavailable.")
    rec = harness.upload()
    harness.process(rec["recording_id"])
    final = harness.get(rec["recording_id"]).json()
    assert (final["status"], final["error"]["code"]) == ("failed", "summarization_failed")
    assert harness.get(rec["recording_id"], "/transcript").status_code == 200
    summary = harness.get(rec["recording_id"], "/summary")
    assert summary.status_code == 409 and summary.json()["error"]["code"] == "conflict"


def test_retry_after_summarization_failure_reuses_transcript(harness: Harness) -> None:
    harness.llm.error = ProviderError("rate_limited", "Rate limit.")
    rec = harness.upload()
    harness.process(rec["recording_id"])
    transcript = harness.get(rec["recording_id"], "/transcript").json()
    assert len(harness.stt.calls) == 1

    harness.llm.error = None
    retry = harness.process(rec["recording_id"])
    assert retry.status_code == 202
    assert retry.json()["status"] == "summarizing"  # skips transcription
    assert len(harness.stt.calls) == 1  # no second paid/limited transcription call
    assert harness.get(rec["recording_id"]).json()["status"] == "ready"
    assert (
        harness.get(rec["recording_id"], "/transcript").json()["segments"]
        == (transcript["segments"])
    )


def test_retry_after_transcription_failure_transcribes_again(harness: Harness) -> None:
    harness.stt.error = ProviderError("unavailable", "Down.")
    rec = harness.upload()
    harness.process(rec["recording_id"])
    harness.stt.error = None
    retry = harness.process(rec["recording_id"])
    assert retry.json()["status"] == "transcribing"
    assert harness.get(rec["recording_id"]).json()["status"] == "ready"
    assert len(harness.stt.calls) == 2


def test_unknown_recording_is_404(harness: Harness) -> None:
    for method, suffix in (("post", "/process"), ("get", "/transcript"), ("get", "/summary")):
        response = harness.client.request(method.upper(), f"{URL}/rec_0000000000000000{suffix}")
        assert response.status_code == 404, suffix


def test_reads_before_processing_are_409(harness: Harness) -> None:
    rec = harness.upload()
    for suffix in ("/transcript", "/summary"):
        response = harness.get(rec["recording_id"], suffix)
        assert response.status_code == 409
        assert response.json()["error"]["details"] == {"status": "uploaded", "reason": "not_ready"}


def test_missing_file_is_409_and_state_unchanged(harness: Harness) -> None:
    rec = harness.upload()
    harness.stored_path(rec["recording_id"]).unlink()
    response = harness.process(rec["recording_id"])
    assert response.status_code == 409
    assert response.json()["error"]["details"]["reason"] == "file_missing"
    assert harness.get(rec["recording_id"]).json()["status"] == "uploaded"


@pytest.mark.parametrize(
    ("status", "reason"), [("transcribing", "already_processing"), ("ready", "already_ready")]
)
def test_duplicate_processing_is_rejected(harness: Harness, status, reason) -> None:
    rec = harness.upload()
    with harness.session_factory() as db:
        db.execute(update(RecordingRow).values(status=status))
        db.commit()
    response = harness.process(rec["recording_id"])
    assert response.status_code == 409
    assert response.json()["error"]["details"]["reason"] == reason
    assert harness.stt.calls == []


def test_concurrent_claim_only_one_wins(harness: Harness, monkeypatch) -> None:
    """Simulate a second request claiming the row between our read and our conditional UPDATE."""
    rec = harness.upload()
    real_get = processing_service.recording_service.get_recording_row

    def stale_read(db, recording_id):
        row = real_get(db, recording_id)  # still 'uploaded' in this session
        with harness.session_factory() as other:
            other.execute(update(RecordingRow).values(status="transcribing"))
            other.commit()
        return row

    monkeypatch.setattr(processing_service.recording_service, "get_recording_row", stale_read)
    with harness.session_factory() as db:
        with pytest.raises(processing_service.AppError) as exc:
            processing_service.start_processing(
                db, harness.settings, FakeProviders(harness.settings, harness.stt, harness.llm),
                rec["recording_id"],
            )  # fmt: skip
    assert exc.value.status_code == 409


def test_interrupted_jobs_are_recovered_on_restart(tmp_path: Path, media_dir: Path) -> None:
    MEDIA.update({ext: media_dir / f"lesson.{ext}" for ext in CONTENT_TYPES})
    settings = make_settings(tmp_path)
    stt, llm = FakeSTT(), FakeLLM()

    def app_with_fakes():
        app = create_app(make_settings(tmp_path))
        app.dependency_overrides[get_processing_providers] = lambda: FakeProviders(
            settings, stt, llm
        )
        return app

    with TestClient(app_with_fakes()) as client:
        h = Harness(client, settings, stt, llm)
        a, b = h.upload()["recording_id"], h.upload()["recording_id"]
        llm.error = ProviderError("unavailable", "down")
        h.process(b)  # b now has a transcript
        llm.error = None
        with h.session_factory() as db:  # simulate the server dying mid-job
            db.execute(
                update(RecordingRow).where(RecordingRow.id == a).values(status="transcribing")
            )
            db.execute(
                update(RecordingRow).where(RecordingRow.id == b).values(status="summarizing")
            )
            db.commit()

    with TestClient(app_with_fakes()) as client:  # restart
        h = Harness(client, settings, stt, llm)
        assert h.get(a).json()["error"]["code"] == "transcription_interrupted"
        assert h.get(b).json()["error"]["code"] == "summarization_interrupted"
        assert h.get(a).json()["status"] == h.get(b).json()["status"] == "failed"
        calls = len(stt.calls)
        assert h.process(b).json()["status"] == "summarizing"  # transcript reused
        assert len(stt.calls) == calls
        assert h.get(b).json()["status"] == "ready"


def test_results_survive_restart(tmp_path: Path, media_dir: Path) -> None:
    MEDIA.update({ext: media_dir / f"lesson.{ext}" for ext in CONTENT_TYPES})
    settings = make_settings(tmp_path)
    stt, llm = FakeSTT(), FakeLLM()
    app = create_app(settings)
    app.dependency_overrides[get_processing_providers] = lambda: FakeProviders(settings, stt, llm)
    with TestClient(app) as client:
        h = Harness(client, settings, stt, llm)
        rec = h.upload()
        h.process(rec["recording_id"])
        transcript = h.get(rec["recording_id"], "/transcript").json()
        summary = h.get(rec["recording_id"], "/summary").json()

    with TestClient(create_app(make_settings(tmp_path))) as client:  # no providers needed to read
        assert client.get(f"{URL}/{rec['recording_id']}/transcript").json() == transcript
        assert client.get(f"{URL}/{rec['recording_id']}/summary").json() == summary
        with client.app.state.session_factory() as db:
            count = len(db.scalars(select(TranscriptSegmentRow)).all())
        assert count == len(transcript["segments"])


# --- Groq adapters (SDK mocked: request shape, response parsing, error mapping) -------------


class _Recorder:
    def __init__(self, result=None, error=None):
        self.result, self.error, self.kwargs = result, error, None

    def create(self, **kwargs):
        self.kwargs = kwargs
        if self.error:
            raise self.error
        return self.result


def _groq_status_error(cls_name: str, status: int):
    import groq

    request = httpx.Request("POST", "https://api.groq.com/openai/v1/x")
    response = httpx.Response(status, request=request)
    return getattr(groq, cls_name)("error", response=response, body=None)


def _stt_client(recorder):
    class Audio:
        transcriptions = recorder

    class Client:
        audio = Audio()

    return Client()


def test_groq_stt_request_and_parsing(tmp_path: Path) -> None:
    chunk = tmp_path / "chunk_0000.flac"
    chunk.write_bytes(b"fLaC")
    recorder = _Recorder(
        {
            "text": "hello world",
            "language": "English",
            "segments": [
                {
                    "id": 0,
                    "start": 0.0,
                    "end": 1.5,
                    "text": " hello",
                    "no_speech_prob": 0.01,
                    "avg_logprob": -0.2,
                },
                {"id": 1, "start": 1.5, "end": 2.0, "text": " world"},
            ],
        }  # fmt: skip
    )
    stt = GroqSpeechToText(
        api_key="k", model="whisper-large-v3-turbo", client=_stt_client(recorder)
    )
    result = stt.transcribe(chunk, duration_seconds=2.0, language=None)
    assert recorder.kwargs["model"] == "whisper-large-v3-turbo"
    assert recorder.kwargs["response_format"] == "verbose_json"
    assert recorder.kwargs["timestamp_granularities"] == ["segment"]
    assert recorder.kwargs["file"][0] == "chunk_0000.flac"
    assert "language" not in recorder.kwargs
    assert result.language == "english"
    assert result.segments[0] == RawSegment(0.0, 1.5, " hello", 0.01, -0.2)


def test_groq_stt_missing_segments_is_bad_response() -> None:
    with pytest.raises(ProviderError) as exc:
        parse_verbose_transcription({"text": "words but no timestamps"}, None)
    assert exc.value.kind == "bad_response"
    assert parse_verbose_transcription({"text": ""}, "en").segments == []


@pytest.mark.parametrize(
    ("cls_name", "status", "kind"),
    [
        ("RateLimitError", 429, "rate_limited"),
        ("AuthenticationError", 401, "auth"),
        ("InternalServerError", 503, "unavailable"),
        ("BadRequestError", 400, "bad_request"),
    ],
)
def test_groq_errors_are_translated(tmp_path: Path, cls_name, status, kind) -> None:
    chunk = tmp_path / "c.flac"
    chunk.write_bytes(b"fLaC")
    recorder = _Recorder(error=_groq_status_error(cls_name, status))
    stt = GroqSpeechToText(api_key="k", model="m", client=_stt_client(recorder))
    with pytest.raises(ProviderError) as exc:
        stt.transcribe(chunk, duration_seconds=1.0, language="en")
    assert exc.value.kind == kind
    assert recorder.kwargs["language"] == "en"


def _llm_client(recorder):
    class Chat:
        completions = recorder

    class Client:
        chat = Chat()

    return Client()


def _completion(content: str, finish_reason: str = "stop"):
    class Message:
        pass

    class Choice:
        pass

    class Response:
        pass

    message, choice, response = Message(), Choice(), Response()
    message.content = content
    choice.message, choice.finish_reason = message, finish_reason
    response.choices = [choice]
    return response


def test_groq_llm_uses_strict_json_schema() -> None:
    recorder = _Recorder(_completion(json.dumps({"summary": "s", "key_points": [], "topics": []})))
    llm = GroqJsonLLM(api_key="k", model="openai/gpt-oss-20b", client=_llm_client(recorder))
    result = llm.complete_json(
        system="sys", user="usr", schema_name="lesson_summary",
        schema=summary_service.SUMMARY_SCHEMA, max_output_tokens=100,
    )  # fmt: skip
    assert result["summary"] == "s"
    fmt = recorder.kwargs["response_format"]
    assert fmt["type"] == "json_schema" and fmt["json_schema"]["strict"] is True
    assert recorder.kwargs["model"] == "openai/gpt-oss-20b"
    assert recorder.kwargs["reasoning_effort"] == "low"
    assert recorder.kwargs["include_reasoning"] is False


@pytest.mark.parametrize(("content", "finish"), [("{}", "length"), ("not json", "stop")])
def test_groq_llm_bad_responses(content, finish) -> None:
    llm = GroqJsonLLM(
        api_key="k", model="m", client=_llm_client(_Recorder(_completion(content, finish)))
    )
    with pytest.raises(ProviderError) as exc:
        llm.complete_json(system="", user="", schema_name="x", schema={}, max_output_tokens=1)
    assert exc.value.kind == "bad_response"


def test_summary_schema_is_strict_mode_compatible() -> None:
    """Groq strict mode: every object lists all properties as required, no extra properties."""

    def walk(node):
        if isinstance(node, dict):
            if node.get("type") == "object":
                assert node["additionalProperties"] is False
                assert set(node["required"]) == set(node["properties"])
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)

    walk(summary_service.SUMMARY_SCHEMA)
    walk(summary_service.NOTES_SCHEMA)

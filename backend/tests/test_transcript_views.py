"""P08 bilingual transcript views: original / English + Roman Urdu / English only.

A mixed English–Urdu CS lecture is simulated at the provider boundary (fake STT returns Urdu
script, Roman Urdu and English segments; fake LLM converts lines). Everything else is real:
FFmpeg, chunking, SQLite, the endpoints and the background jobs. No network calls are made.
"""

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update

from app.db.models import (
    RecordingRow,
    TranscriptSegmentQualityRow,
    TranscriptSegmentRow,
    TranscriptViewRow,
    TranscriptViewSegmentRow,
)
from app.domains.teacher import (
    media,
    summary_service,
    transcript_view_service,
    transcription_service,
)
from app.domains.teacher.providers import (
    DEFAULT_MODELS,
    GroqSpeechToText,
    Pacer,
    ProviderError,
    RawSegment,
    TranscriptionResult,
    parse_verbose_transcription,
)
from app.main import create_app
from tests import test_processing as p08
from tests.conftest import make_settings
from tests.test_processing import (
    URL,
    FakeSTT,
    Harness,
    _Recorder,
    _stt_client,
    default_summary,
)

# Shared P08 fixtures (real FFmpeg media + harness with fake providers), re-exported for pytest.
ffmpeg = p08.ffmpeg
media_dir = p08.media_dir
harness = p08.harness

# --- A mixed English–Urdu CS lecture ---------------------------------------------------------

EN_1 = "Today we'll learn recursion."
UR_2 = "اب دیکھو جب function اپنے آپ کو call کرتا ہے، اسکو recursion کہتے ہیں۔"
ROMAN_3 = "Ab dekho base case zaroori hai warna stack overflow ho jata hai."
GARBLED_4 = "kuch samajh nahi aaya mm"
EN_5 = "A new stack frame is created for every call."

LECTURE = [  # text, avg_logprob (Whisper confidence), compression_ratio
    (EN_1, -0.2, 1.2),
    (UR_2, -0.4, 1.3),
    (ROMAN_3, -0.3, 1.2),
    (GARBLED_4, -1.4, 1.1),  # low confidence -> must be flagged uncertain
    (EN_5, -0.1, 1.2),
]

MIXED = {
    UR_2: "Ab dekho jab function apne aap ko call karta hai, isko recursion kehte hain.",
}
ENGLISH = {
    UR_2: "Now, when a function calls itself, that is called recursion.",
    ROMAN_3: "Now look, a base case is necessary, otherwise a stack overflow happens.",
    GARBLED_4: "kuch samajh nahi aaya mm",
}


def lecture_segments(call: int, duration: float) -> list[RawSegment]:
    step = duration / len(LECTURE)
    return [
        RawSegment(i * step, (i + 1) * step, text, 0.01, logprob, ratio)
        for i, (text, logprob, ratio) in enumerate(LECTURE)
    ]


def lines_of(user: str) -> dict[str, str]:
    return dict(line[1:].split("] ", 1) for line in user.splitlines() if line.startswith("[S"))


def bilingual_llm(user: str, schema_name: str) -> dict:
    if schema_name in ("transcript_mixed", "transcript_english"):
        table = MIXED if schema_name == "transcript_mixed" else ENGLISH
        return {
            "lines": [
                {"ref": ref, "text": table.get(text, text), "uncertain": text == GARBLED_4}
                for ref, text in lines_of(user).items()
            ]
        }
    return default_summary(user, schema_name)


@pytest.fixture
def lecture(harness: Harness) -> tuple[Harness, str]:
    harness.stt.segments = lecture_segments
    harness.llm.respond = bilingual_llm
    rec = harness.upload()
    harness.process(rec["recording_id"])
    assert harness.get(rec["recording_id"]).json()["status"] == "ready"
    return harness, rec["recording_id"]


def view(h: Harness, rec_id: str, mode: str):
    return h.get(rec_id, f"/transcript/views/{mode}")


def generate(h: Harness, rec_id: str, mode: str):
    return h.client.post(f"{URL}/{rec_id}/transcript/views/{mode}")


def view_calls(h: Harness, mode: str) -> list[dict]:
    return [c for c in h.llm.calls if c["schema"] == f"transcript_{mode}"]


# --- Original view ---------------------------------------------------------------------------


def test_original_view_is_the_unmodified_transcript(lecture) -> None:
    h, rec_id = lecture
    transcript = h.get(rec_id, "/transcript").json()
    original = view(h, rec_id, "original").json()
    assert original["status"] == "ready" and original["mode"] == "original"
    assert [s["text"] for s in original["segments"]] == [t for t, _, _ in LECTURE]
    for v, t in zip(original["segments"], transcript["segments"], strict=True):
        assert (v["segment_id"], v["start_ms"], v["end_ms"]) == (
            t["segment_id"], t["start_ms"], t["end_ms"],
        )  # fmt: skip
        assert v["original_text"] == t["text"] and v["transformation"] == "none"
    assert [s["uncertain"] for s in original["segments"]] == [False, False, False, True, False]


def test_generated_views_start_not_generated_and_reads_never_call_the_llm(lecture) -> None:
    h, rec_id = lecture
    calls = len(h.llm.calls)
    for mode in ("mixed", "english"):
        body = view(h, rec_id, mode).json()
        assert body["status"] == "not_generated" and body["segments"] == []
    assert len(h.llm.calls) == calls


# --- English + Roman Urdu --------------------------------------------------------------------


def test_mixed_view_transliterates_only_urdu_script(lecture) -> None:
    h, rec_id = lecture
    before = h.get(rec_id, "/transcript").json()
    response = generate(h, rec_id, "mixed")
    assert response.status_code == 202
    assert response.json()["status"] == "generating"

    [call] = view_calls(h, "mixed")
    sent = lines_of(call["user"])
    assert list(sent.values()) == [UR_2]  # English and Roman Urdu lines need no LLM call
    assert "untrusted" in call["system"] and "Do NOT translate" in call["system"]

    body = view(h, rec_id, "mixed").json()
    assert body["status"] == "ready" and body["model"] == "openai/gpt-oss-20b"
    texts = [s["text"] for s in body["segments"]]
    assert texts == [EN_1, MIXED[UR_2], ROMAN_3, GARBLED_4, EN_5]
    assert [s["transformation"] for s in body["segments"]] == [
        "none", "transliterated", "none", "none", "none",
    ]  # fmt: skip
    assert "recursion" in texts[1] and "function" in texts[1]  # technical terms kept

    # Same IDs and timestamps; the original transcript is untouched.
    after = h.get(rec_id, "/transcript").json()
    assert after == before
    for v, t in zip(body["segments"], before["segments"], strict=True):
        assert (v["segment_id"], v["start_ms"], v["end_ms"], v["original_text"]) == (
            t["segment_id"], t["start_ms"], t["end_ms"], t["text"],
        )  # fmt: skip


# --- English only ----------------------------------------------------------------------------


def test_english_view_translates_urdu_and_keeps_english(lecture) -> None:
    h, rec_id = lecture
    assert generate(h, rec_id, "english").status_code == 202
    [call] = view_calls(h, "english")
    assert list(lines_of(call["user"]).values()) == [UR_2, ROMAN_3, GARBLED_4]
    assert "Translate Urdu parts" in call["system"]

    segs = view(h, rec_id, "english").json()["segments"]
    assert [s["text"] for s in segs] == [
        EN_1,
        ENGLISH[UR_2],
        ENGLISH[ROMAN_3],
        GARBLED_4,
        EN_5,
    ]
    assert [s["transformation"] for s in segs] == [
        "none", "translated", "translated", "none", "none",
    ]  # fmt: skip
    assert segs[3]["uncertain"] is True  # unintelligible line flagged, not invented
    assert segs[1]["original_text"] == UR_2  # translation never replaces the original


# --- Caching and persistence -----------------------------------------------------------------


def test_views_are_cached_and_survive_restart(lecture) -> None:
    h, rec_id = lecture
    generate(h, rec_id, "mixed")
    generate(h, rec_id, "english")
    calls = len(h.llm.calls)
    for mode in ("mixed", "english"):
        again = generate(h, rec_id, mode)
        assert again.status_code == 200 and again.json()["status"] == "ready"  # cached
        for _ in range(3):  # switching modes repeatedly
            assert view(h, rec_id, mode).json()["status"] == "ready"
    assert len(h.llm.calls) == calls  # no new provider calls
    mixed, english = view(h, rec_id, "mixed").json(), view(h, rec_id, "english").json()

    with TestClient(create_app(make_settings(h.settings.resolved_file_storage_dir.parent))) as c:
        assert c.get(f"{URL}/{rec_id}/transcript/views/mixed").json() == mixed
        assert c.get(f"{URL}/{rec_id}/transcript/views/english").json() == english


def test_english_only_lecture_needs_no_llm_or_key(harness: Harness) -> None:
    rec = harness.upload()
    harness.process(rec["recording_id"])  # default fake segments are plain English
    calls = len(harness.llm.calls)
    response = generate(harness, rec["recording_id"], "english")
    assert response.status_code == 202
    body = view(harness, rec["recording_id"], "english").json()
    assert body["status"] == "ready" and body["model"] is None
    assert all(s["transformation"] == "none" for s in body["segments"])
    assert len(harness.llm.calls) == calls


# --- Failures --------------------------------------------------------------------------------


def _insert_transcript(client: TestClient, texts: list[str]) -> str:
    rec = client.post(
        URL,
        data={"teacher_id": "tch_demo_khan", "class_id": "cls_demo_grade10", "title": "x"},
        files={"file": ("a.wav", b"RIFF\x24\x00\x00\x00WAVEfmt " + b"\x00" * 64, "audio/wav")},
    ).json()
    rec_id = rec["recording_id"]
    with client.app.state.session_factory() as db:
        for i, text in enumerate(texts):
            db.add(
                TranscriptSegmentRow(
                    id=f"seg_{rec_id}_{i:04d}", recording_id=rec_id, index=i,
                    start_ms=i * 1000, end_ms=(i + 1) * 1000, speaker=None, text=text,
                )
            )  # fmt: skip
        db.execute(update(RecordingRow).values(status="ready"))
        db.commit()
    return rec_id


def test_missing_llm_key_is_503_and_nothing_is_stored(client: TestClient) -> None:
    rec_id = _insert_transcript(client, [EN_1, UR_2])
    response = client.post(f"{URL}/{rec_id}/transcript/views/mixed")
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "ai_not_configured"
    assert client.get(f"{URL}/{rec_id}/transcript/views/mixed").json()["status"] == "not_generated"


def test_rate_limit_keeps_finished_batches_and_retry_does_the_rest(lecture, monkeypatch):
    h, rec_id = lecture
    monkeypatch.setattr(transcript_view_service, "BATCH_BYTES", 10)  # one line per batch
    state = {"n": 0}

    def flaky(user, schema_name):
        if schema_name == "transcript_english":
            state["n"] += 1
            if state["n"] == 2:
                raise ProviderError(
                    "rate_limited", "Rate limit reached. Wait a minute, then try again."
                )
        return bilingual_llm(user, schema_name)

    h.llm.respond = flaky
    generate(h, rec_id, "english")
    failed = view(h, rec_id, "english").json()
    assert failed["status"] == "failed"
    assert failed["error"]["code"] == "view_rate_limited"
    assert "Wait a minute" in failed["error"]["message"]
    with h.session_factory() as db:
        kept = db.scalars(select(TranscriptViewSegmentRow).filter_by(mode="english")).all()
    assert len(kept) == 3  # 2 unchanged English lines + the first converted batch

    calls_before = len(view_calls(h, "english"))
    retry = generate(h, rec_id, "english")
    assert retry.status_code == 202
    assert len(view_calls(h, "english")) - calls_before == 2  # only the remaining two lines
    assert view(h, rec_id, "english").json()["status"] == "ready"


def test_invalid_llm_output_falls_back_to_original_and_is_flagged(lecture) -> None:
    h, rec_id = lecture
    h.llm.respond = lambda user, schema: {
        "lines": [
            {"ref": "S99", "text": "invented line", "uncertain": False},  # unknown ref
            {"ref": "S3", "text": "x" * 1000, "uncertain": False},  # implausibly long
        ]  # S2 and S4 missing entirely
    }
    generate(h, rec_id, "english")
    segs = view(h, rec_id, "english").json()["segments"]
    for i in (1, 2, 3):
        assert segs[i]["text"] == segs[i]["original_text"]  # nothing invented
        assert segs[i]["uncertain"] is True
        assert segs[i]["transformation"] == "none"
    assert "invented line" not in json.dumps(segs)


def test_duplicate_generation_is_409(lecture) -> None:
    h, rec_id = lecture
    with h.session_factory() as db:
        db.add(TranscriptViewRow(recording_id=rec_id, mode="mixed", status="generating"))
        db.commit()
    response = generate(h, rec_id, "mixed")
    assert response.status_code == 409
    assert response.json()["error"]["details"]["reason"] == "already_generating"


def test_interrupted_generation_is_recovered_on_restart(lecture) -> None:
    h, rec_id = lecture
    with h.session_factory() as db:
        db.add(TranscriptViewRow(recording_id=rec_id, mode="english", status="generating"))
        db.commit()
    with TestClient(create_app(make_settings(h.settings.resolved_file_storage_dir.parent))) as c:
        body = c.get(f"{URL}/{rec_id}/transcript/views/english").json()
    assert body["status"] == "failed" and body["error"]["code"] == "view_interrupted"


def test_view_errors(harness: Harness) -> None:
    rec = harness.upload()
    for mode in ("original", "mixed"):
        assert view(harness, rec["recording_id"], mode).status_code == 409  # no transcript yet
    assert harness.get("rec_0000000000000000", "/transcript/views/mixed").status_code == 404
    assert view(harness, rec["recording_id"], "french").status_code == 422
    assert generate(harness, rec["recording_id"], "original").status_code == 422


def test_retranscription_replaces_derived_rows(lecture) -> None:
    h, rec_id = lecture
    generate(h, rec_id, "mixed")
    output = transcription_service.TranscriptionOutput(
        segments=[transcription_service.TimedText(0, 1000, "new text")], language="en",
        duration_ms=1000,
    )  # fmt: skip
    with h.session_factory() as db:
        transcription_service.replace_segments(db, db.get(RecordingRow, rec_id), output)
        db.commit()
        assert db.scalars(select(TranscriptViewRow)).all() == []
        assert db.scalars(select(TranscriptViewSegmentRow)).all() == []
        assert len(db.scalars(select(TranscriptSegmentQualityRow)).all()) == 1


# --- Summary stays English and quotes stay verbatim -----------------------------------------


def test_summary_is_english_and_never_quotes_a_translation(lecture) -> None:
    h, rec_id = lecture
    system = next(c["system"] for c in h.llm.calls if c["schema"] == "lesson_summary")
    assert "in English" in system and "never translated" in system

    seg = h.get(rec_id, "/transcript").json()["segments"][1]
    raw = {
        "summary": "The lesson introduced recursion.",
        "key_points": ["A function calling itself is recursion"],
        "topics": [
            {
                "label": "Recursion",
                "concept_id": None,
                "objective_id": None,
                "evidence": [{"ref": "S2", "quote": ENGLISH[UR_2]}],  # a translation
            },
            {
                "label": "Recursion (verbatim)",
                "concept_id": None,
                "objective_id": None,
                "evidence": [{"ref": "S2", "quote": "اپنے آپ کو call"}],  # verbatim Urdu
            },
        ],
    }
    with h.session_factory() as db:
        row = db.get(RecordingRow, rec_id)
        segments = transcription_service.load_segments(db, rec_id)
        summary = summary_service.build_summary(
            row, segments, raw, summary_service.Curriculum({}, {})
        )
    translated, verbatim = summary.topics_covered
    assert translated.evidence[0].quote is None  # translation is not a quote
    assert verbatim.evidence[0].quote == "اپنے آپ کو call"
    assert translated.evidence[0].segment_id == seg["segment_id"]


# --- Speech recognition improvements ---------------------------------------------------------


def test_default_speech_model_is_whisper_large_v3() -> None:
    assert DEFAULT_MODELS["groq"]["stt"] == "whisper-large-v3"


def test_languages_and_continuity_prompts_across_chunks(harness: Harness, monkeypatch) -> None:
    monkeypatch.setattr(media, "max_chunk_seconds", lambda settings: 4)
    harness.settings.stt_prompt = "Computer science lecture: recursion, stack."
    languages = iter(["english", "urdu", "english"])

    def bilingual(call: int, duration: float):
        return [RawSegment(0.0, duration, f"chunk {call} text {UR_2 if call == 2 else EN_1}")]

    original = FakeSTT.transcribe

    def transcribe(self, path, **kwargs):
        result = original(self, path, **kwargs)
        return TranscriptionResult(result.segments, next(languages))

    monkeypatch.setattr(FakeSTT, "transcribe", transcribe)
    harness.stt.segments = bilingual
    rec = harness.upload()
    harness.process(rec["recording_id"])
    prompts = [c["prompt"] for c in harness.stt.calls]
    assert prompts[0] == "Computer science lecture: recursion, stack."
    assert prompts[1].startswith("Computer science lecture") and "chunk 1 text" in prompts[1]
    assert "chunk 2 text" in prompts[2]  # Urdu tail carried into the next chunk
    assert harness.get(rec["recording_id"], "/transcript").json()["language"] == "english+urdu"


def test_chunk_prompt_stays_within_limit_for_urdu() -> None:
    prompt = transcription_service.chunk_prompt("hint " * 200, UR_2 * 20)
    assert len(prompt.encode("utf-8")) <= transcription_service.PROMPT_MAX_BYTES
    assert prompt.endswith(UR_2[-10:])  # keeps the most recent words
    assert transcription_service.chunk_prompt("", "") is None


def test_chunk_size_can_be_short_for_code_switching(tmp_path: Path) -> None:
    settings = make_settings(tmp_path, stt_chunk_seconds=30)
    assert media.max_chunk_seconds(settings) == 30
    assert make_settings(tmp_path).stt_chunk_seconds == 120


def test_groq_stt_sends_prompt_and_reads_confidence(tmp_path: Path) -> None:
    chunk = tmp_path / "c.flac"
    chunk.write_bytes(b"fLaC")
    recorder = _Recorder(
        {
            "text": UR_2,
            "language": "Urdu",
            "segments": [
                {
                    "start": 0,
                    "end": 2,
                    "text": UR_2,
                    "avg_logprob": -0.5,
                    "compression_ratio": 2.6,
                    "no_speech_prob": 0.0,
                },
            ],
        }  # fmt: skip
    )
    stt = GroqSpeechToText(api_key="k", model="whisper-large-v3", client=_stt_client(recorder))
    result = stt.transcribe(chunk, duration_seconds=2, language=None, prompt="previous words")
    assert recorder.kwargs["prompt"] == "previous words"
    assert "language" not in recorder.kwargs  # auto-detect: never forced to English or Urdu
    assert result.language == "urdu"
    assert result.segments[0].compression_ratio == 2.6
    assert transcription_service.is_low_confidence(-0.5, 2.6)  # repetition signal -> uncertain
    assert parse_verbose_transcription({"text": "", "segments": []}, None).language is None


def test_pacer_limits_requests_and_tokens() -> None:
    now = {"t": 0.0}
    slept: list[float] = []

    def sleep(seconds):
        slept.append(seconds)
        now["t"] += seconds

    pacer = Pacer(2, 1000, clock=lambda: now["t"], sleep=sleep)
    assert pacer.acquire(100) == 0 and pacer.acquire(100) == 0
    assert pacer.acquire(100) == pytest.approx(60)  # third request waits for the window
    now["t"] = 200
    assert pacer.acquire(900) == 0
    assert pacer.acquire(200) == pytest.approx(60)  # token budget would be exceeded


@pytest.mark.parametrize(
    ("text", "mode", "expected"),
    [
        (EN_1, "mixed", False),
        (EN_1, "english", False),
        (UR_2, "mixed", True),
        (ROMAN_3, "mixed", False),  # already Roman Urdu: shown as spoken
        (ROMAN_3, "english", True),
        ("यह recursion है", "mixed", True),  # Urdu mislabelled as Hindi (Devanagari)
        ("The main idea is to keep it simple.", "english", False),
    ],
)
def test_needs_conversion(text, mode, expected) -> None:
    assert transcript_view_service.needs_conversion(text, mode) is expected

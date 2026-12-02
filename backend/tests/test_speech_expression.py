"""Expressive narration: how lines are performed, and how each engine is told.

No network: the cloud voices get fake HTTP clients.
"""

import base64
import io
import wave
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.domains.speech.audio import join_wavs, read_wav
from app.domains.speech.direction import Cue, direct, plain
from app.domains.speech.expressive import (
    GeminiProvider,
    OrpheusProvider,
    gemini_script,
    orpheus_script,
)
from app.domains.speech.providers import (
    SpeechUnavailableError,
    get_expressive_provider_factory,
    get_speech_provider_factory,
    perform_by_pace,
)
from app.main import create_app
from tests.conftest import make_settings

GOSSIP = (
    "Girl... WAIT. You need to hear this. So there's this queen called the nucleus, right? "
    "But guess who's actually releasing the energy? The mitochondria! The DRAMA."
)
SAVAGE = "EXCUSE ME?! What happened to that minus sign? Okay, let's fix it. You're welcome."


def wav(seconds: float = 0.5, rate: int = 24000) -> bytes:
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b"\x01\x00" * int(rate * seconds))
    return out.getvalue()


# --- Direction ---------------------------------------------------------------------------------
def test_the_words_are_never_changed() -> None:
    for pid, text in [("juicy_gossip", GOSSIP), ("playful_savage", SAVAGE)]:
        assert plain(direct(text, pid, "playful", 3)) == text


def test_gossip_is_performed_as_gossip() -> None:
    cues = direct(GOSSIP, "juicy_gossip", "playful", 3)
    emotions = [c.emotion for c in cues]
    assert emotions[0] == "conspiratorial"  # "Girl..." hushed
    assert "dramatic" in emotions  # "guess who..." suspense
    reveal = next(c for c in cues if c.text.startswith("The mitochondria"))
    assert reveal.emotion == "excited" and reveal.pause_before_ms >= 300  # a beat, then the reveal
    assert cues[-1].sound == "laugh"


def test_savage_reacts_then_explains_clearly() -> None:
    cues = direct(SAVAGE, "playful_savage", "playful", 3)
    assert cues[0].emotion == "disbelief" and cues[0].sound == "gasp"
    assert sum(1 for c in cues if c.sound) == 1  # one acted noise, not a noise per sentence
    assert next(c for c in cues if c.text.startswith("Okay")).emotion != "disbelief"
    assert cues[-1].emotion == "sarcastic"


def test_each_personality_sounds_different_on_the_same_line() -> None:
    line = "Mitochondria release energy by aerobic respiration. Which organelle is that?"
    first = {pid: direct(line, pid, "neutral", 2)[0].emotion
             for pid in ("supportive_friend", "playful_savage", "juicy_gossip",
                         "professional_teacher", "exam_focused")}  # fmt: skip
    assert len(set(first.values())) == 5


def test_subtle_intensity_has_no_acted_noises() -> None:
    assert not any(c.sound for c in direct(GOSSIP, "juicy_gossip", "playful", 1))


# --- Engines -----------------------------------------------------------------------------------
def test_orpheus_gets_directions_it_knows_and_never_brackets_from_the_lesson() -> None:
    cues = direct("Girl... [psst] WAIT. The mitochondria! The DRAMA.", "juicy_gossip", "playful", 3)
    units = orpheus_script(cues)
    joined = " ".join(t for t, _ in units)
    assert "[whisper]" not in joined  # an animated gossip, never a whisper (it sounded wrong)
    assert "[dramatic]" in joined and "[giggling]" in joined
    assert "[psst]" not in joined and "psst" in joined  # the tutor's own brackets are removed
    for tag in __import__("re").findall(r"\[([^\]]+)\]", joined):
        assert tag in {"dramatic", "excited", "giggling", "building suspense", "dramatic gasp"}


def test_gemini_gets_a_style_and_inline_sounds() -> None:
    transcript, style = gemini_script(direct(GOSSIP, "juicy_gossip", "playful", 3))
    assert style.startswith("Read this ") and "gossip" in style and "hushed" not in style
    assert "<laugh>" in transcript and "<short pause>" in transcript
    assert "[" not in transcript


class FakeHttp:
    def __init__(self, responses: list[Any]) -> None:
        self.responses, self.sent = responses, []

    def post(self, url: str, headers: dict, json: dict) -> Any:
        self.sent.append((url, json))
        return self.responses.pop(0)


class R:
    def __init__(self, status: int, content: bytes = b"", data: Any = None) -> None:
        self.status_code, self.content, self._data = status, content, data

    def json(self) -> Any:
        return self._data


def test_orpheus_splits_long_lines_and_puts_real_silence_before_a_reveal() -> None:
    http = FakeHttp([R(200, wav(0.5)) for _ in range(5)])
    provider = OrpheusProvider("key", client=http)
    audio = provider.perform(direct(GOSSIP, "juicy_gossip", "playful", 3), "hannah", 1.0)
    assert all(len(body["input"]) <= 200 for _, body in http.sent)
    assert all(body["voice"] == "hannah" for _, body in http.sent)
    frames, rate, *_ = read_wav(audio)
    assert len(frames) / 2 / rate > 0.5 * len(http.sent)  # the pauses are real silence


def test_orpheus_explains_what_the_student_has_to_do() -> None:
    terms = R(400, b"{}", {"error": {"code": "model_terms_required"}})
    blocked = OrpheusProvider("key", client=FakeHttp([terms]))
    assert blocked.check() is None
    with pytest.raises(SpeechUnavailableError, match="Accept the Orpheus model's terms"):
        blocked.perform([Cue("Hi.")], "troy", 1.0)
    assert "Accept the Orpheus" in (blocked.check() or "")  # the catalog says so from now on
    with pytest.raises(SpeechUnavailableError, match="limit"):
        OrpheusProvider("key", client=FakeHttp([R(429)])).perform([Cue("Hi.")], "troy", 1.0)
    capped = OrpheusProvider("key", client=FakeHttp([R(200, wav())] * 3), per_minute=1)
    capped.perform([Cue("Hi.")], "troy", 1.0)
    with pytest.raises(SpeechUnavailableError, match="limit"):  # refused locally, not queued
        capped.perform([Cue("Again.")], "troy", 1.0)


def test_gemini_audio_is_returned_as_wav() -> None:
    pcm = b"\x00\x01" * 2400
    inline = {"mimeType": "audio/L16;codec=pcm;rate=24000", "data": base64.b64encode(pcm).decode()}
    body = {"candidates": [{"content": {"parts": [{"inlineData": inline}]}}]}
    http = FakeHttp([R(200, b"", body)])
    audio = GeminiProvider("key", client=http).perform(direct(GOSSIP, "juicy_gossip"), "Leda", 1.0)
    assert read_wav(audio)[0] == pcm
    sent = http.sent[0][1]
    voice = sent["generationConfig"]["speechConfig"]["voiceConfig"]["prebuiltVoiceConfig"]
    assert voice["voiceName"] == "Leda"
    assert sent["contents"][0]["parts"][0]["text"].startswith("Read this ")


def test_kokoro_performs_with_pace_and_pauses() -> None:
    class Local:
        speeds: list[float] = []

        def synthesize(self, text: str, voice: str, speed: float, exaggeration: float) -> bytes:
            self.speeds.append(speed)
            return wav(0.3)

    local = Local()
    audio = perform_by_pace(local, direct(GOSSIP, "juicy_gossip", "playful", 3), "af_nicole", 1.0)
    assert len(set(local.speeds)) > 1  # hushed and excited parts at different paces
    assert len(join_wavs([(audio, 0)])) == len(audio)


# --- Endpoint ----------------------------------------------------------------------------------
class FakeCloud:
    name = "orpheus"
    expressive = True

    def __init__(self) -> None:
        self.performed: list[tuple[list[Cue], str]] = []
        self.fail: str | None = None

    def check(self) -> str | None:
        return None

    def voices(self):
        from app.contracts.speech import SpeechVoice

        return [SpeechVoice(voice_id="hannah", name="Hannah", description="d"),
                SpeechVoice(voice_id="troy", name="Troy", description="d")]  # fmt: skip

    def default_voice(self, personality: str) -> str:
        return "troy" if personality == "playful_savage" else "hannah"

    def perform(self, cues: list[Cue], voice: str, speed: float) -> bytes:
        if self.fail:
            raise SpeechUnavailableError(self.fail)
        self.performed.append((cues, voice))
        return wav(0.2)


@pytest.fixture
def cloud() -> FakeCloud:
    return FakeCloud()


@pytest.fixture
def client(tmp_path: Path, cloud: FakeCloud) -> Iterator[TestClient]:
    app = create_app(make_settings(tmp_path))
    app.dependency_overrides[get_speech_provider_factory] = lambda: lambda _s: None
    app.dependency_overrides[get_expressive_provider_factory] = lambda: lambda _s: cloud
    with TestClient(app) as c:
        yield c


def test_the_catalog_offers_the_expressive_voice(client: TestClient) -> None:
    catalog = client.get("/api/v1/instructor/speech/catalog").json()
    assert catalog["available"] is False  # no local voice here
    expressive = catalog["expressive"]
    assert expressive["available"] and expressive["provider"] == "orpheus"
    savage = next(d for d in expressive["defaults"] if d["personality"] == "playful_savage")
    assert savage["voice_id"] == "troy"


def test_expressive_lines_are_performed_with_cues(client: TestClient, cloud: FakeCloud) -> None:
    r = client.post("/api/v1/instructor/speech", json={
        "text": SAVAGE, "personality": "playful_savage", "tone": "playful",
        "engine": "expressive", "intensity": 3})  # fmt: skip
    assert r.status_code == 200 and r.content.startswith(b"RIFF")
    cues, voice = cloud.performed[0]
    assert voice == "troy" and cues[0].emotion == "disbelief" and plain(cues) == SAVAGE
    again = client.post("/api/v1/instructor/speech", json={
        "text": SAVAGE, "personality": "playful_savage", "tone": "playful",
        "engine": "expressive", "intensity": 3})  # fmt: skip
    assert again.headers["X-Speech-Cache"] == "hit" and len(cloud.performed) == 1


def test_a_used_up_free_limit_is_a_clear_503(client: TestClient, cloud: FakeCloud) -> None:
    cloud.fail = "The expressive voice's free limit is used up for now."
    r = client.post("/api/v1/instructor/speech", json={"text": "Hi.", "engine": "expressive"})
    assert r.status_code == 503
    assert r.json()["error"]["details"]["reason"] == "speech_quota"


def test_the_engine_gets_the_words_without_lesson_markup(
    client: TestClient, cloud: FakeCloud
) -> None:
    body = {
        "text": GOSSIP,
        "personality": "juicy_gossip",
        "tone": "playful",
        "engine": "expressive",
    }
    client.post("/api/v1/instructor/speech", json=body)
    cues, _ = cloud.performed[0]
    assert all("[" not in c.text and "<" not in c.text for c in cues)


def test_orpheus_stays_inside_the_free_characters_per_minute() -> None:
    from app.domains.speech.expressive import _Pacer

    pacer = _Pacer(per_minute=100, chars_per_minute=300)
    pacer.take(200)
    with pytest.raises(SpeechUnavailableError, match="limit"):
        pacer.take(200)  # would need most of a minute: refused, never queued
    pacer.take(90)  # still fits


def test_gemini_gets_one_retry_when_it_returns_no_audio() -> None:
    pcm = b"\x00\x01" * 2400
    inline = {"mimeType": "audio/L16;codec=pcm;rate=24000", "data": base64.b64encode(pcm).decode()}
    empty = {"candidates": [{"finishReason": "OTHER"}]}
    good = {"candidates": [{"content": {"parts": [{"inlineData": inline}]}}]}
    http = FakeHttp([R(200, b"", empty), R(200, b"", good)])
    audio = GeminiProvider("key", client=http).perform([Cue("Hi.")], "Leda", 1.0)
    assert read_wav(audio)[0] == pcm and len(http.sent) == 2
    assert "Say exactly these words" in http.sent[0][1]["contents"][0]["parts"][0]["text"]


def test_a_short_groq_rate_limit_is_waited_out_once() -> None:
    class Limited(R):
        headers = {"retry-after": "0.1"}

    limited = Limited(
        429, b"", {"error": {"message": "Rate limit reached. Please try again in 100ms."}}
    )
    http = FakeHttp([limited, R(200, wav(0.2))])
    audio = OrpheusProvider("key", client=http).perform([Cue("Hi.")], "troy", 1.0)
    assert audio.startswith(b"RIFF") and len(http.sent) == 2

    class Long(R):
        headers: dict = {}

    long = Long(429, b"", {"error": {"message": "Rate limit reached. Please try again in 41s."}})
    with pytest.raises(SpeechUnavailableError, match="limit"):
        OrpheusProvider("key", client=FakeHttp([long])).perform([Cue("Hi.")], "troy", 1.0)


def test_a_used_up_daily_allowance_is_reported_until_it_comes_back() -> None:
    class Daily(R):
        headers: dict = {}

    message = "Rate limit reached ... tokens per day (TPD): Limit 3600. Please try again in 24m0s."
    provider = OrpheusProvider(
        "key", client=FakeHttp([Daily(429, b"", {"error": {"message": message}})])
    )
    with pytest.raises(SpeechUnavailableError, match="limit"):
        provider.perform([Cue("Hi.")], "troy", 1.0)
    assert "daily allowance is used up (back in about 24 min)" in (provider.check() or "")

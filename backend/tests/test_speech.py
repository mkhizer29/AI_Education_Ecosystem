"""Tutor speech: optional, cached, different for every personality, and never a hard failure."""

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.contracts.speech import SpeechVoice
from app.domains.speech import delivery
from app.domains.speech.providers import (
    KOKORO_CAST,
    KokoroProvider,
    OpenAICompatibleProvider,
    SpeechUnavailableError,
    get_speech_provider_factory,
)
from app.main import create_app
from tests.conftest import make_settings

API = "/api/v1/instructor/speech"
WAV = b"RIFF" + b"\x00" * 60


class FakeProvider:
    name = "fake"

    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []
        self.fail = False

    def check(self) -> str | None:
        return None

    def voices(self) -> list[SpeechVoice]:
        return [SpeechVoice(voice_id=v, name=n, description=d) for v, (n, d) in KOKORO_CAST.items()]

    def synthesize(self, text: str, voice_id: str, speed: float, exaggeration: float) -> bytes:
        if self.fail:
            raise SpeechUnavailableError("The local voice couldn't say that line.")
        self.calls.append(
            {"text": text, "voice": voice_id, "speed": speed, "exaggeration": exaggeration}
        )
        return WAV


@pytest.fixture
def fake() -> FakeProvider:
    return FakeProvider()


@pytest.fixture
def client(tmp_path: Path, fake: FakeProvider) -> Iterator[TestClient]:
    app = create_app(make_settings(tmp_path))
    app.dependency_overrides[get_speech_provider_factory] = lambda: lambda _settings: fake
    with TestClient(app) as c:
        yield c


def say(client: TestClient, **body: Any):
    return client.post(API, json={"text": "The nucleus holds the instructions.", **body})


def test_without_a_provider_the_classroom_is_told_to_use_the_browser(tmp_path: Path) -> None:
    with TestClient(create_app(make_settings(tmp_path))) as c:
        catalog = c.get(f"{API}/catalog").json()
        assert catalog["available"] is False and catalog["voices"] == []
        assert "No speech provider" in catalog["reason"]
        r = say(c)
        assert r.status_code == 503
        assert r.json()["error"]["details"]["reason"] == "speech_unavailable"


def test_an_unknown_provider_is_reported_not_crashed(tmp_path: Path) -> None:
    with TestClient(create_app(make_settings(tmp_path, tts_provider="megavoice"))) as c:
        assert "megavoice" in c.get(f"{API}/catalog").json()["reason"]


def test_every_personality_has_its_own_voice_and_pace(client: TestClient) -> None:
    catalog = client.get(f"{API}/catalog").json()
    defaults = {d["personality"]: d for d in catalog["defaults"]}
    assert len(defaults) == 5
    assert len({d["voice_id"] for d in defaults.values()}) == 5
    assert len({d["rate"] for d in defaults.values()}) == 5
    known = {v["voice_id"] for v in catalog["voices"]}
    assert all(d["voice_id"] in known for d in defaults.values())


def test_preview_and_lesson_use_the_same_request_and_the_same_audio(
    client: TestClient, fake: FakeProvider
) -> None:
    first = say(client, personality="juicy_gossip", tone="playful")
    again = say(client, personality="juicy_gossip", tone="playful")
    assert first.status_code == again.status_code == 200
    assert first.headers["content-type"] == "audio/wav"
    assert (first.headers["x-speech-cache"], again.headers["x-speech-cache"]) == ("miss", "hit")
    assert first.content == again.content and len(fake.calls) == 1


def test_voice_is_independent_of_personality(client: TestClient, fake: FakeProvider) -> None:
    say(client, personality="juicy_gossip", voice_id="bm_george")
    say(client, personality="juicy_gossip")
    assert [c["voice"] for c in fake.calls] == ["bm_george", "af_nicole"]
    assert fake.calls[0]["speed"] == fake.calls[1]["speed"], "pace still comes from the personality"


def test_every_personality_has_a_clearly_different_speaker() -> None:
    from app.domains.speech import delivery
    from app.domains.speech.providers import KOKORO_CAST

    voices = [p.voice_id for p in delivery.PROFILES.values()]
    assert len(set(voices)) == len(voices) == 5
    # gender + accent (af/am/bf/bm) or a different speaking style tells every pair apart
    kinds = {v: (v[:2], KOKORO_CAST[v][1]) for v in voices}
    assert len(set(kinds.values())) == 5
    assert "af_sarah" not in voices, "measured within 20 Hz of af_heart and bf_emma"


def test_tone_and_pace_change_the_delivery(client: TestClient, fake: FakeProvider) -> None:
    for tone in ("curious", "playful", "celebrating"):
        say(client, personality="juicy_gossip", tone=tone)
    say(client, personality="juicy_gossip", tone="curious", rate=0.8)
    speeds = [c["speed"] for c in fake.calls]
    assert speeds[0] < speeds[1] < speeds[2], "suspense is slow, celebration is fast"
    assert speeds[3] < speeds[0]


def test_provider_failures_are_a_clear_503(client: TestClient, fake: FakeProvider) -> None:
    fake.fail = True
    r = say(client)
    assert r.status_code == 503 and "local voice" in r.json()["error"]["message"]


@pytest.mark.parametrize(
    "body", [{"text": ""}, {"text": "x" * 601}, {"rate": 9}, {"voice_id": "not_a_voice"}]
)
def test_bad_requests_are_rejected(client: TestClient, fake: FakeProvider, body: dict) -> None:
    assert say(client, **body).status_code == 422
    assert fake.calls == []


@pytest.mark.parametrize(
    ("text", "tone", "said"),
    [
        ("It is SCANDALOUS, and the DNA knows.", "neutral", "It is scandalous, and the DNA knows."),
        ("She runs it — all of it.", "neutral", "She runs it, all of it."),
        ("You got it. Well done.", "celebrating", "You got it! Well done."),
        ("I KNOW.", "playful", "I know."),
    ],
)
def test_punctuation_is_shaped_for_the_voice(text: str, tone: str, said: str) -> None:
    assert delivery.express(text, "juicy_gossip", tone) == said


def test_kokoro_explains_what_is_missing(tmp_path: Path, monkeypatch) -> None:
    import app.domains.speech.providers as providers

    provider = KokoroProvider(tmp_path)
    monkeypatch.setattr(providers.importlib.util, "find_spec", lambda _name: None)
    assert "requirements-tts.txt" in provider.check()
    monkeypatch.setattr(providers.importlib.util, "find_spec", lambda _name: object())
    assert "download_voice_model" in provider.check()


def test_the_voice_is_warmed_only_when_the_natural_voice_is_wanted(
    client: TestClient, fake: FakeProvider
) -> None:
    warmed: list[bool] = []
    fake.warm = lambda: warmed.append(True)  # type: ignore[attr-defined]
    client.get(f"{API}/catalog")
    assert warmed == []  # a browser-voice lesson never loads the model
    client.get(f"{API}/catalog", params={"warm": "true"})
    assert warmed == [True]


def test_a_prefetch_never_waits_behind_the_current_line(
    client: TestClient, fake: FakeProvider
) -> None:
    from app.domains.speech import router as speech_router

    asyncio_lock = speech_router._voice.lock
    import asyncio

    loop = asyncio.new_event_loop()
    loop.run_until_complete(asyncio_lock.acquire())  # the voice is busy with another line
    try:
        r = say(client, priority="ahead")
        assert r.status_code == 503 and r.json()["error"]["details"]["reason"] == "speech_busy"
        assert fake.calls == []
    finally:
        asyncio_lock.release()
        loop.close()
    assert say(client, priority="ahead").status_code == 200  # free again: prefetch works


def test_too_many_waiting_lines_are_refused_not_queued(
    client: TestClient, fake: FakeProvider, monkeypatch
) -> None:
    from app.domains.speech import router as speech_router

    monkeypatch.setattr(speech_router._voice, "waiting", speech_router.MAX_WAITING)
    r = say(client)
    assert r.status_code == 503 and r.json()["error"]["details"]["reason"] == "speech_busy"


def test_kokoro_runs_politely() -> None:
    from app.domains.speech.providers import default_threads

    assert default_threads(20) == 4 and default_threads(8) == 2 and default_threads(2) == 2


def test_a_missing_model_is_not_warmed(tmp_path: Path) -> None:
    provider = KokoroProvider(tmp_path)
    provider.warm()
    assert provider._warming is False and provider._engine is None


class FakeHttp:
    def __init__(self, status: int = 200, content: bytes = WAV) -> None:
        self.status, self.content, self.sent = status, content, []

    def post(self, url: str, json: dict[str, Any]):
        self.sent.append((url, json))
        outer = self

        class R:
            status_code = outer.status
            content = outer.content

        return R()


def test_a_local_speech_server_gets_the_emotion_setting() -> None:
    http = FakeHttp()
    provider = OpenAICompatibleProvider(
        "http://localhost:8004/v1/", "chatterbox", ["Emily"], "", http
    )
    assert provider.synthesize("Hi.", "af_sarah", 1.1, 0.85) == WAV
    url, body = http.sent[0]
    assert url == "http://localhost:8004/v1/audio/speech"
    assert body["voice"] == "Emily" and body["exaggeration"] == 0.85
    json.dumps(body)


@pytest.mark.parametrize("http", [FakeHttp(status=500), FakeHttp(content=b"<html>")])
def test_a_broken_speech_server_is_unavailable_not_audio(http: FakeHttp) -> None:
    provider = OpenAICompatibleProvider("http://localhost:1", "", [], "", http)
    with pytest.raises(SpeechUnavailableError):
        provider.synthesize("Hi.", "x", 1.0, 0.5)


def test_the_catalog_reports_how_fast_the_voice_is(client: TestClient, fake: FakeProvider) -> None:
    fake.realtime_factor = 1.7  # type: ignore[attr-defined]  # e.g. a laptop on battery
    assert client.get(f"{API}/catalog").json()["realtime_factor"] == 1.7


def test_kokoro_measures_its_speed_on_real_lines() -> None:
    provider = KokoroProvider(Path("missing"))
    assert provider.realtime_factor is None  # unknown until a line has been made

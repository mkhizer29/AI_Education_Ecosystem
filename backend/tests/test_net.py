"""S07 — connections to AI providers that don't hang on broken networks."""

import socket
import time

import pytest

from app.core import net
from app.core.config import Settings
from app.domains.instructor.llm import GroqTeachingModel
from app.domains.teacher.providers import ProcessingProviders

V6 = (socket.AF_INET6, socket.SOCK_STREAM, 6, "", ("2a06:98c1::1", 443, 0, 0))
V4 = (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("104.18.38.236", 443))


@pytest.fixture(autouse=True)
def fresh():
    net.forget()
    yield
    net.forget()


def network(monkeypatch, addresses, working=()):
    tried = []

    def connects(family, address):
        tried.append(family)
        return family in working

    monkeypatch.setattr(net.socket, "getaddrinfo", lambda *a, **k: addresses)
    monkeypatch.setattr(net, "_connects", connects)
    return tried


@pytest.mark.parametrize(
    ("addresses", "working", "broken"),
    [
        ([V6, V6, V4], (socket.AF_INET,), True),  # seen live
        ([V6, V4], (socket.AF_INET, socket.AF_INET6), False),
        ([V4], (socket.AF_INET,), False),
        ([V6], (socket.AF_INET6,), False),  # an IPv6-only network keeps using IPv6
        ([V6], (), False),
        ([V6, V4], (), False),  # offline: don't blame IPv6
    ],
)
def test_broken_ipv6_is_detected(monkeypatch, addresses, working, broken) -> None:
    network(monkeypatch, addresses, working)
    assert net.broken_ipv6("api.example") is broken


def test_the_result_is_remembered_then_checked_again(monkeypatch) -> None:
    tried = network(monkeypatch, [V6, V4], (socket.AF_INET,))
    for _ in range(3):
        assert net.broken_ipv6("api.example") is True
    assert len(tried) == 2  # one probe of each kind
    later = time.monotonic() + net.REMEMBER_SECONDS + 1
    monkeypatch.setattr(net.time, "monotonic", lambda: later)
    net.broken_ipv6("api.example")
    assert len(tried) == 4


def test_no_dns_is_left_to_the_call_itself(monkeypatch) -> None:
    def fail(*_, **__):
        raise OSError("no DNS")

    monkeypatch.setattr(net.socket, "getaddrinfo", fail)
    assert net.broken_ipv6("api.example") is False


def test_clients_are_shared_and_never_hang_on_connecting(monkeypatch) -> None:
    monkeypatch.setattr(net, "broken_ipv6", lambda _: True)
    one = net.groq_client("key", timeout=30, max_retries=0)
    assert net.groq_client("key", timeout=30, max_retries=0) is one
    assert net.groq_client("other", timeout=30, max_retries=0) is not one
    assert (one.timeout.connect, one.timeout.read, one.max_retries) == (5, 30, 0)


def test_people_waiting_get_short_limits_and_background_work_gets_long_ones(monkeypatch) -> None:
    monkeypatch.setattr(net, "broken_ipv6", lambda _: False)
    settings = Settings(
        _env_file=None, llm_provider="groq", llm_api_key="k", stt_provider="groq", stt_api_key="k"
    )
    providers = ProcessingProviders(settings)
    waiting = providers.llm(interactive=True).client
    background = providers.llm().client
    assert (waiting.timeout.read, waiting.max_retries) == (30, 0)
    assert (background.timeout.read, background.max_retries) == (120, 3)
    assert providers.speech_to_text().client.max_retries == 3
    tutor = GroqTeachingModel("k", "m", tokens_per_minute=None, requests_per_minute=10)._client
    assert (tutor.timeout.read, tutor.max_retries) == (30, 0)

"""Connections to AI providers that don't hang (S07).

Found live: on a network with broken IPv6, Python tried two dead IPv6 addresses for 21 seconds each
before using IPv4, on every AI call. `broken_ipv6` notices this with one short test, and provider
clients are kept and reused so a connection isn't opened for every call.
"""

import contextlib
import logging
import socket
import threading
import time
from typing import Any

logger = logging.getLogger("app.net")

PROBE_SECONDS = 1.0
REMEMBER_SECONDS = 300.0
CONNECT_SECONDS = 5.0

_lock = threading.Lock()
_probes: dict[str, tuple[float, bool]] = {}
_clients: dict[tuple, Any] = {}


def _connects(family: int, address: tuple) -> bool:
    with contextlib.closing(socket.socket(family, socket.SOCK_STREAM)) as s:
        s.settimeout(PROBE_SECONDS)
        try:
            s.connect(address)
            return True
        except OSError:
            return False


def broken_ipv6(host: str, port: int = 443) -> bool:
    """True when `host` has IPv6 addresses that don't answer while its IPv4 ones do.

    The result is remembered for a few minutes. IPv6-only networks are never affected.
    """
    now = time.monotonic()
    with _lock:
        known = _probes.get(host)
        if known and now - known[0] < REMEMBER_SECONDS:
            return known[1]
    try:
        found = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError:
        return False  # no DNS: the call itself will report it
    v6 = [(f, a) for f, _, _, _, a in found if f == socket.AF_INET6]
    v4 = [(f, a) for f, _, _, _, a in found if f == socket.AF_INET]
    broken = bool(v6 and v4) and not _connects(*v6[0]) and _connects(*v4[0])
    if broken and not (known and known[1]):
        logger.warning("IPv6 to %s doesn't work on this network: using IPv4", host)
    with _lock:
        _probes[host] = (now, broken)
    return broken


def groq_client(api_key: str, *, timeout: float, max_retries: int) -> Any:
    """A shared Groq client per setting. Its connection pool is safe to use from many threads."""
    import groq
    import httpx

    ipv4 = broken_ipv6("api.groq.com")
    key = (api_key, timeout, max_retries, ipv4)
    with _lock:
        client = _clients.get(key)
        if client is None:
            limits = httpx.Timeout(timeout, connect=CONNECT_SECONDS)
            # An IPv4 source address makes the dead IPv6 attempts fail at once.
            transport = httpx.HTTPTransport(local_address="0.0.0.0") if ipv4 else None
            client = _clients[key] = groq.Groq(
                api_key=api_key,
                timeout=limits,
                max_retries=max_retries,
                http_client=groq.DefaultHttpxClient(transport=transport, timeout=limits),
            )
    return client


def forget() -> None:
    """Drop remembered probes and clients (tests)."""
    with _lock:
        _probes.clear()
        _clients.clear()

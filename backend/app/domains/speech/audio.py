"""Small WAV helpers shared by the voice engines (no extra dependencies)."""

import io
import wave


def read_wav(data: bytes) -> tuple[bytes, int, int, int]:
    """(frames, sample rate, channels, sample width) of a WAV file."""
    with wave.open(io.BytesIO(data)) as w:
        return w.readframes(w.getnframes()), w.getframerate(), w.getnchannels(), w.getsampwidth()


def join_wavs(parts: list[tuple[bytes, int]]) -> bytes:
    """Concatenate WAV clips, each preceded by `pause_ms` of silence (same format required)."""
    frames: list[bytes] = []
    rate = channels = width = 0
    for data, pause_ms in parts:
        f, r, c, w = read_wav(data)
        rate, channels, width = rate or r, channels or c, width or w
        if (r, c, w) != (rate, channels, width):
            raise ValueError("clips in different formats")
        if pause_ms > 0:
            frames.append(b"\x00" * (int(rate * pause_ms / 1000) * channels * width))
        frames.append(f)
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(channels or 1)
        w.setsampwidth(width or 2)
        w.setframerate(rate or 24000)
        w.writeframes(b"".join(frames))
    return out.getvalue()


def pcm_to_wav(pcm: bytes, rate: int = 24000) -> bytes:
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return out.getvalue()

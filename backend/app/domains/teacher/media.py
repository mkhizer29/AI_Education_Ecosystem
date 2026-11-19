"""Audio preparation for transcription (P08). Owner: Khizer.

Pipeline (all work happens in a temporary directory; the uploaded original is only read):
1. `prepare_audio`: FFmpeg extracts the first audio track of any supported upload (MP3, WAV, M4A,
   MP4, WebM — video included) into 16 kHz mono 16-bit PCM WAV, the format Whisper uses
   internally. That gives an exact sample count, so every timestamp below is measured, not guessed.
2. `plan_chunks`: splits long audio into chunks no longer than `stt_chunk_seconds` and small enough
   for the provider's per-request limit (Groq free tier: 25 MB). Each cut is moved to the quietest
   200 ms window in the 15 s before the target point, so words are not split and chunks do not
   need to overlap (no duplicated text at boundaries).
3. `encode_chunk`: writes one chunk as lossless FLAC (about half the size of WAV), which Groq
   recommends for uploads.

FFmpeg is found via `FFMPEG_BINARY`, then `ffmpeg` on PATH, then the static binary shipped with the
`imageio-ffmpeg` package (installed by `npm run setup`).
"""

import logging
import math
import shutil
import subprocess
import sys
import wave
from array import array
from dataclasses import dataclass
from pathlib import Path

from app.core.config import Settings

logger = logging.getLogger("app.teacher.media")

SAMPLE_RATE = 16_000
SAMPLE_WIDTH = 2  # bytes, PCM s16le
BYTES_PER_SECOND = SAMPLE_RATE * SAMPLE_WIDTH  # mono
# Groq free tier: 25 MB per transcription request. Keep a margin for multipart/FLAC headers.
PROVIDER_MAX_REQUEST_BYTES = 25 * 1024 * 1024
REQUEST_SAFETY_MARGIN_BYTES = 512 * 1024
SILENCE_SEARCH_SECONDS = 15
SILENCE_WINDOW_SECONDS = 0.2
FFMPEG_TIMEOUT_SECONDS = 30 * 60


class MediaError(Exception):
    """A recoverable media problem; `code` is stored on the recording as its error code."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class PreparedAudio:
    path: Path
    frames: int

    @property
    def duration_ms(self) -> int:
        return round(self.frames * 1000 / SAMPLE_RATE)


@dataclass(frozen=True)
class Chunk:
    index: int
    start_frame: int
    end_frame: int

    @property
    def start_ms(self) -> int:
        return round(self.start_frame * 1000 / SAMPLE_RATE)

    @property
    def end_ms(self) -> int:
        return round(self.end_frame * 1000 / SAMPLE_RATE)

    @property
    def duration_seconds(self) -> float:
        return (self.end_frame - self.start_frame) / SAMPLE_RATE


# --- FFmpeg ---------------------------------------------------------------------------------


def find_ffmpeg(settings: Settings) -> str | None:
    """Return a usable ffmpeg executable path, or None."""
    if settings.ffmpeg_binary:
        configured = settings.ffmpeg_binary
        return configured if Path(configured).is_file() else shutil.which(configured)
    on_path = shutil.which("ffmpeg")
    if on_path:
        return on_path
    try:
        import imageio_ffmpeg  # optional, pinned in requirements.txt

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:  # not installed or no binary for this platform
        return None


def require_ffmpeg(settings: Settings) -> str:
    exe = find_ffmpeg(settings)
    if exe is None:
        raise MediaError(
            "ffmpeg_missing",
            "FFmpeg is not available, so the recording's audio cannot be prepared. Install FFmpeg "
            "(see docs/teacher-processing.md) or run `npm run setup`, then retry processing.",
        )
    return exe


def _run_ffmpeg(ffmpeg: str, args: list[str]) -> None:
    command = [ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-y", *args]
    try:
        result = subprocess.run(
            command, capture_output=True, text=True, timeout=FFMPEG_TIMEOUT_SECONDS, check=False
        )
    except FileNotFoundError as exc:
        raise MediaError("ffmpeg_missing", "FFmpeg could not be started.") from exc
    except subprocess.TimeoutExpired as exc:
        raise MediaError("media_timeout", "Preparing the audio took too long.") from exc
    if result.returncode != 0:
        detail = (result.stderr or "").strip()
        logger.warning("ffmpeg failed (%s): %s", result.returncode, detail[-500:])
        if "matches no streams" in detail or "does not contain any stream" in detail:
            raise MediaError("no_audio_track", "The recording does not contain an audio track.")
        raise MediaError(
            "media_decode_failed", "The recording's audio could not be decoded by FFmpeg."
        )


# --- Preparation ----------------------------------------------------------------------------


def prepare_audio(ffmpeg: str, source: Path, workdir: Path) -> PreparedAudio:
    """Extract the first audio track as 16 kHz mono PCM WAV (source is never modified)."""
    output = workdir / "audio.wav"
    _run_ffmpeg(
        ffmpeg,
        [
            "-i",
            str(source),
            "-map",
            "0:a:0",
            "-vn",
            "-ac",
            "1",
            "-ar",
            str(SAMPLE_RATE),
            "-c:a",
            "pcm_s16le",
            "-f",
            "wav",
            str(output),
        ],
    )
    with wave.open(str(output), "rb") as wav:
        frames = wav.getnframes()
    if frames == 0:
        raise MediaError("empty_audio", "The recording's audio track is empty.")
    return PreparedAudio(path=output, frames=frames)


def max_chunk_seconds(settings: Settings) -> int:
    """Longest chunk allowed by configuration and by the provider's request size limit."""
    by_size = (PROVIDER_MAX_REQUEST_BYTES - REQUEST_SAFETY_MARGIN_BYTES) // BYTES_PER_SECOND
    return max(1, min(settings.stt_chunk_seconds, by_size))


def _samples(wav: wave.Wave_read, start: int, count: int) -> array:
    wav.setpos(start)
    data = array("h")
    data.frombytes(wav.readframes(count))
    if sys.byteorder == "big":
        data.byteswap()
    return data


def _quietest_frame(wav: wave.Wave_read, lo: int, hi: int) -> int:
    """Centre of the lowest-energy window in [lo, hi). Falls back to `hi` if the range is tiny."""
    window = max(1, int(SILENCE_WINDOW_SECONDS * SAMPLE_RATE))
    if hi - lo < window * 2:
        return hi
    samples = _samples(wav, lo, hi - lo)
    best_energy, best_start = math.inf, len(samples) - window
    for start in range(0, len(samples) - window + 1, window // 2):
        segment = samples[start : start + window]
        energy = sum(s * s for s in segment)
        if energy < best_energy:
            best_energy, best_start = energy, start
    return lo + best_start + window // 2


def plan_chunks(audio: PreparedAudio, max_seconds: int) -> list[Chunk]:
    """Contiguous, non-overlapping chunks covering the whole audio, each <= max_seconds."""
    max_frames = max_seconds * SAMPLE_RATE
    if audio.frames <= max_frames:
        return [Chunk(0, 0, audio.frames)]
    search = min(SILENCE_SEARCH_SECONDS * SAMPLE_RATE, max_frames // 2)
    chunks: list[Chunk] = []
    start = 0
    with wave.open(str(audio.path), "rb") as wav:
        while audio.frames - start > max_frames:
            target = start + max_frames
            cut = _quietest_frame(wav, target - search, target)
            chunks.append(Chunk(len(chunks), start, cut))
            start = cut
    chunks.append(Chunk(len(chunks), start, audio.frames))
    return chunks


def encode_chunk(ffmpeg: str, audio: PreparedAudio, chunk: Chunk, workdir: Path) -> Path:
    """Write one chunk as FLAC. Sample-accurate because the input is PCM WAV."""
    output = workdir / f"chunk_{chunk.index:04d}.flac"
    _run_ffmpeg(
        ffmpeg,
        [
            "-i",
            str(audio.path),
            "-af",
            f"atrim=start_sample={chunk.start_frame}:end_sample={chunk.end_frame},"
            "asetpts=PTS-STARTPTS",
            "-c:a",
            "flac",
            str(output),
        ],
    )
    size = output.stat().st_size
    if size > PROVIDER_MAX_REQUEST_BYTES - REQUEST_SAFETY_MARGIN_BYTES:
        raise MediaError(
            "chunk_too_large", "A prepared audio chunk exceeds the provider's 25 MB request limit."
        )
    return output

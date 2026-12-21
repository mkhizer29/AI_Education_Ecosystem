"""Listen-and-compare samples: the same seven Biology lines with each voice engine, read plainly
and with speech direction (docs/speech.md). Writes WAV files and a measurements JSON.

    cd backend
    python -m app.scripts.voice_samples ../voice-samples kokoro,orpheus,gemini ../.env

Cloud engines use the keys in the given .env (never printed) and count against their free limits
(14 requests per engine, more for long lines).
"""

import io
import json
import re
import sys
import time
import wave
from dataclasses import replace
from pathlib import Path
from typing import Any

from app.domains.speech import delivery
from app.domains.speech.direction import Cue, direct

SCRIPTS: list[tuple[str, str, str, str]] = [
    (
        "1_explanation",
        "professional_teacher",
        "neutral",
        "Mitochondria are where aerobic respiration happens. They release energy from glucose "
        "for the cell to use. So which organelle would a muscle cell have lots of?",
    ),
    (
        "2_gossip",
        "juicy_gossip",
        "playful",
        "Girl... WAIT. You need to hear this. So there's this queen called the nucleus, right? "
        "She's literally running the entire cell. But guess who's actually releasing the "
        "energy? The mitochondria! The DRAMA.",
    ),
    (
        "3_sarcasm",
        "playful_savage",
        "playful",
        "EXCUSE ME?! The nucleus? It's in charge, sure, but it does not release energy! Okay. "
        "Look at the mitochondria. That's where respiration releases the energy.",
    ),
    (
        "4_celebration",
        "supportive_friend",
        "celebrating",
        "YES! That's it! Mitochondria, because respiration releases energy. Look at you go!",
    ),
    (
        "5_wrong_answer",
        "playful_savage",
        "playful",
        "Ooh, bold choice. Wrong, but bold. The nucleus controls the cell, but it doesn't "
        "release energy.",
    ),
    (
        "6_remediation",
        "supportive_friend",
        "encouraging",
        "Not quite, but that's totally fine. You're right that the nucleus controls the cell. "
        "But controlling the cell isn't the same as releasing energy for it.",
    ),
    (
        "7_question",
        "exam_focused",
        "curious",
        "Key term: aerobic respiration. Which organelle releases energy, the nucleus or the "
        "mitochondria? Say the exact word.",
    ),
]


def seconds(audio: bytes) -> float:
    with wave.open(io.BytesIO(audio)) as w:
        return w.getnframes() / w.getframerate()


def env_value(env: str, name: str) -> str:
    match = re.search(rf"^{name}=(.*)$", env, re.M)
    return match.group(1).strip() if match else ""


def engine(name: str, env: str) -> Any:
    if name == "kokoro":
        from app.domains.speech.providers import KokoroProvider

        provider = KokoroProvider(threads=0)
        provider.synthesize("Ready.", "af_heart", 1.0, 0.5)  # load before timing
        return provider
    if name == "orpheus":
        from app.domains.speech.expressive import OrpheusProvider

        return OrpheusProvider(env_value(env, "LLM_API_KEY"), per_minute=1000)
    if name == "gemini":
        from app.domains.speech.expressive import GeminiProvider

        return GeminiProvider(
            env_value(env, "GEMINI_API_KEY"),
            env_value(env, "TTS_EXPRESSIVE_MODEL"),
            per_minute=1000,
        )
    raise SystemExit(f"Unknown engine {name!r}: use kokoro, orpheus or gemini.")


def render(name: str, provider: Any, pid: str, tone: str, text: str, directed: bool) -> bytes:
    speed = delivery.speed(pid, tone, 1.0)
    if name == "kokoro":
        voice = delivery.profile(pid).voice_id
        if not directed:
            return provider.synthesize(delivery.express(text, pid, tone), voice, speed, 0.5)
        cues = [
            replace(c, text=delivery.express(c.text, pid, tone)) for c in direct(text, pid, tone, 3)
        ]
        return provider.perform(cues, voice, speed)
    voice = provider.default_voice(pid)
    return provider.perform(direct(text, pid, tone, 3) if directed else [Cue(text)], voice, speed)


def main(out_dir: str, engines: str, env_path: str = "") -> None:
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    env = Path(env_path).read_text(encoding="utf-8") if env_path else ""
    log: list[dict[str, Any]] = []
    for name in engines.split(","):
        provider = engine(name, env)
        for sample, pid, tone, text in SCRIPTS:
            for label, directed in (("plain", False), ("directed", True)):
                started = time.perf_counter()
                try:
                    audio = render(name, provider, pid, tone, text, directed)
                except Exception as exc:  # report it and carry on with the next sample
                    log.append({"engine": name, "sample": sample, "variant": label,
                                "error": str(exc)[:160]})  # fmt: skip
                    print(name, sample, label, "ERROR", exc, flush=True)
                    continue
                row = {
                    "engine": name,
                    "sample": sample,
                    "variant": label,
                    "personality": pid,
                    "generate_s": round(time.perf_counter() - started, 2),
                    "audio_s": round(seconds(audio), 2),
                }
                (out / f"{name}_{sample}_{label}.wav").write_bytes(audio)
                log.append(row)
                print(json.dumps(row), flush=True)
    (out / f"measurements_{engines.replace(',', '_')}.json").write_text(
        json.dumps(log, indent=1), encoding="utf-8"
    )


if __name__ == "__main__":
    main(*sys.argv[1:4])

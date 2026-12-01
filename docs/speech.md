# Tutor speech

Optional natural narration behind one interface (`backend/app/domains/speech/`). With nothing set
up, the classroom uses the browser's voices and works exactly the same.

## Turning it on (free, offline)

```bash
cd backend
.venv/Scripts/python.exe -m pip install -r requirements-tts.txt   # macOS/Linux: .venv/bin/python
.venv/Scripts/python.exe -m app.scripts.download_voice_model      # about 120 MB, checksum-verified
# .env: TTS_PROVIDER=kokoro, then restart the backend
```

## Options that were evaluated (1 December 2026)

Measured on the development laptop: i7-1370P, no NVIDIA GPU, 16 GB RAM with about 1 GB free, on
battery (CPU at 58-80%). RTF = synthesis time / audio time, below 1 is faster than real time.
Mains power and a quieter machine should be faster; that was not measured.

| | Kokoro-82M (int8, ONNX) | Supertonic 3 | Chatterbox |
|---|---|---|---|
| RTF here | 1.2-1.3 (8 threads) | 0.9 at 3 steps, 1.2-1.4 at 5 | not run: no GPU, and too little free RAM |
| Memory | about 0.65 GB | about 0.6 GB | several GB (published, not measured) |
| English voices | 28 | 10 | voice cloning |
| Emotion control | none (voice, speed, punctuation) | a few tags | exaggeration setting |
| Licence | weights Apache-2.0, wrapper MIT; phonemizer/espeak-ng are **GPL-3.0** | code MIT, model OpenRAIL-M | MIT |
| Note | | vendor reported to be closing | |

**Chosen: Kokoro**, for voice variety and licence of the weights. It is not real-time on this
laptop on battery, so the classroom fetches lines ahead, starts with a short first sentence, caches
clips (replays are instant), warms the model as the classroom opens and falls back to the browser's
voice after 12 s. Expect short pauses between beats on slow machines.

**Chatterbox** (real emotion control) is supported through `TTS_PROVIDER=openai_compatible`:
run a Chatterbox server with an OpenAI-style `/audio/speech` endpoint on a machine with a GPU and
set `TTS_BASE_URL` and `TTS_VOICES`. The personality's `exaggeration` is sent. This path is tested
against a fake server only.

GPL note: espeak-ng and phonemizer are installed only if you choose to, and are not part of the
app's own dependencies. Check the licence before distributing a build that bundles them.

## Personality voices

Picked by measuring the same line: median pitch and pitch range (5th-95th percentile).

| Personality | Voice | Median pitch | Range | Pace |
|---|---|---|---|---|
| Supportive friend | af_heart | 202 Hz | 8.7 st | 0.97 |
| Playful savage | am_fenrir | 148 Hz | 13.5 st (widest) | 1.08 |
| Juicy gossip | af_sarah | 190 Hz | 11.6 st | 1.07, slower for suspense |
| Professional teacher | bf_emma | 185 Hz | 6.1 st (calmest) | 0.94 |
| Exam focused | bm_george | 140 Hz | 10.7 st | 1.04 |

Voice, personality, character, style and pace are independent choices. Previews use the same
request as the lesson.

## Adding a language

Add it to `SpeechLanguage` in `contracts/speech.py`, give voices that speak it, and choose the
voice by language in `delivery.py`. Kokoro has Hindi voices but no Urdu ones.

### English and Urdu in the classroom

Select **Your tutor → Voice → Explanation language → English + اردو**. A bilingual concept
explanation plays before the checkpoint for the six simultaneous-equations units and the authored
concepts in cell structure, photosynthesis, balancing equations and speed/distance/time. Worked
maths, the question and marking remain in English. Urdu is shown in right-to-left subtitles and
the transcript. A matching Urdu browser voice reads that line when available. Otherwise the tutor
leaves reading time and continues in English. The English Kokoro endpoint receives only English
beats. A language change applies to the next turn or replay, preserving the current question.

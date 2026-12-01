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

## Classroom lag: what was measured and fixed (2 December 2026)

Same laptop (i7-1370P, 20 logical cores, on mains, 0.2-0.8 GB RAM free), Biology lesson
`lesson_cell_nucleus_mitochondria`, default 2D tutor, in-app browser.

| | `f1a7049` (browser voice) | `3cc0db9` (Kokoro) |
|---|---|---|
| Start lesson -> first sound | 0.78 s | 3.0 s |
| Browser long tasks / fps | 0 / 59.7 | 1 (177 ms) / 59 |
| Writes to the document root's style | 0/s | 52-92/s (mouth level) |
| Backend CPU while speaking | - | about 50% of the whole machine |
| Free RAM during the lesson | - | fell to 220 MB (backend 660 MB) |

The browser itself stayed at 59 fps: the lag came from the backend speech work starving the
computer. Causes and fixes:

1. **Kokoro kept about 8.6 cores busy**, mostly onnxruntime threads spin-waiting between
   operations. Now: spinning off, 4 threads at most, below-normal process priority. Measured on
   4 sentences (18.6 s of audio), three alternating runs each: 2.31 -> 0.86 CPU-seconds per audio
   second (-63%), 8.6 -> 2.7 cores busy, synthesis still about 3x faster than real time
   (RTF 0.27 -> 0.32).
2. **Unbounded look-ahead.** The classroom asked for the next three beats at once; the server
   synthesised every request even after the browser gave up. Now: only the next line's first clip
   is fetched ahead, marked `priority: "ahead"`, and refused at once while the voice is busy; at
   most two lines may wait; a line whose browser has disconnected is dropped; the current line's
   request is aborted when it is stopped.
3. **The board waited for audio** (up to 14 s) and a slow clip blocked for 12 s. Now the board
   writes when the voice starts or after 1.2 s, and a clip has 4 s before the browser voice says
   that line.
4. **Model memory**: loaded as soon as the classroom opened, and never released. Now loaded only
   when the natural voice is used (`catalog?warm=true`) and unloaded after
   `TTS_IDLE_UNLOAD_SECONDS` (default 300) idle.
5. **Mouth animation** restyled the whole document every frame; now about 30 updates a second,
   written to the tutor SVG only, and only when the level changes.

Separately, "the diagrams disappeared" for the demo student was the engine skipping every
mastered unit: a new lesson now always starts at the first concept and mastered units are a
quick review.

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

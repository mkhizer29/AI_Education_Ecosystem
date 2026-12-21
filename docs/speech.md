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
   operations. Now: spinning off, 4 threads at most. Measured on
   4 sentences (18.6 s of audio), three alternating runs each: 2.31 -> 0.86 CPU-seconds per audio
   second (-63%), 8.6 -> 2.7 cores busy, synthesis still about 3x faster than real time
   (RTF 0.27 -> 0.32).
2. **Unbounded look-ahead.** The classroom asked for the next three beats at once; the server
   synthesised every request even after the browser gave up. Now: only the next line's first clip
   is fetched ahead, marked `priority: "ahead"`, and refused at once while the voice is busy; at
   most two lines may wait; a line whose browser has disconnected is dropped; the current line's
   request is aborted when it is stopped.
3. **The board waited for audio** (up to 14 s) and a slow clip blocked for 12 s. Now the board
   writes when the voice starts or after 1.2 s. A clip has 8 s; after that the rest of the line is
   shown as text with reading time (the voice is never swapped mid-lesson, see below).
4. **Model memory**: loaded as soon as the classroom opened, and never released. Now loaded only
   when the natural voice is used (`catalog?warm=true`) and unloaded after
   `TTS_IDLE_UNLOAD_SECONDS` (default 300) idle.
5. **Mouth animation** restyled the whole document every frame; now about 30 updates a second,
   written to the tutor SVG only, and only when the level changes.

Separately, "the diagrams disappeared" for the demo student was the engine skipping every
mastered unit: a new lesson now always starts at the first concept and mastered units are a
quick review.

### Full-lesson check on the laptop, after the cloud changes (2 December 2026)

Same Biology lesson, in-app browser at 1400x860, laptop **on battery** (33%, 1.9 GHz). Measured in
the page (long tasks, frame times, when sound really starts and stops) and with a 1 s CPU/RAM
sampler. "Backend" is every Python process together.

| | `f1a7049` (smooth checkpoint, browser voice) | `3cc0db9` (Kokoro, before) | now, Natural forced | now, automatic |
|---|---|---|---|---|
| Start lesson -> first sound | 2.5 s | 3.0 s (on mains) | 10.3 s | 1.8 s |
| Silent gap between lines, median / max | 0.43 / 0.45 s | - | 1.2 / 18.7 s | 0.34 / 0.61 s |
| Browser long tasks | 0 | 1 (177 ms) | 4 (worst 717 ms) | 0 |
| Machine CPU, mean / max | 8% / 23% | 17% / 59% | 17% / 41% | 10% / 39% |
| Backend CPU, max | ~0% | 56% | 25% | ~0% |
| Notes on the board after 85 s | 4 items | - | 11 items | 12 items |

What this showed:

* **On battery the natural voice can't keep up.** Kokoro took 1.2-1.9 s to make each second of
  speech (0.3-0.5 s on mains), so whichever line wasn't prefetched made the student wait. The
  backend now measures this on real lines (`realtime_factor` in the catalog, from a warm-up
  sentence on) and the classroom picks Smooth mode for the lesson when it is above 1, saying why
  in Your tutor -> Voice. It never switches back and forth: if the natural voice fails twice
  during a lesson anyway, the rest of that lesson switches once to the browser voice.
* **A slow or rate-limited language model held up every turn** (one opening took 16.9 s; the
  client allowed 60 s plus a retry, and waited up to 20 s for the free-tier budget). The tutor's
  in-character telling now gets 7 s and never queues for the budget; otherwise the built-in
  personality wording is used at once (same facts, same board).
* The "below-normal priority" call never took effect (a Windows handle bug) and is removed: the
  CPU saving above came from no spinning and at most 4 threads. Lowering it properly could move
  synthesis onto efficiency cores and make the voice even slower.

## Expressive delivery (2 December 2026)

Different wording per personality was not enough: every engine read each line in one flat
delivery. Lines are now *directed* before they are spoken (`backend/app/domains/speech/direction.py`):
each sentence gets an emotion (warm, excited, curious, conspiratorial, dramatic, disbelief,
sarcastic, cheeky, gentle, confident, energetic, celebrating), how strongly to play it (from the
personality's intensity), a pace, a pause before it (a beat of silence before a reveal) and, rarely,
a laugh, chuckle, gasp or sigh. The words never change. Each engine gets only what it can perform:

| Engine | What it receives |
|---|---|
| Orpheus (Groq), Expressive mode | inline directions it documents: `[excited]`, `[dramatic]`, `[building suspense]`, `[sarcastic]`, `[casual]`, `[warm]`, `[confidently]`, `[cheerful]`, `[giggling]`, `[dramatic gasp]`; real silence for pauses; 200 characters per request |
| Gemini Flash TTS, Expressive mode | a natural-language style for the line ("in a hushed, conspiratorial gossiping voice, then with dramatic suspense...") and `<laugh>`, `<gasp>`, `<sigh>`, `<short pause>` |
| Kokoro (Natural) | no emotion control: each stretch at its own pace, with real silence before reveals |
| Browser (Smooth) | each sentence its own utterance with its own pitch, rate and loudness |

Expressive mode appears in Your tutor -> Voice when `TTS_EXPRESSIVE_PROVIDER` is set. If the cloud
voice fails twice in a lesson (free limit used up, no connection), that lesson switches once to
Smooth mode and the voice status says why. Orpheus's free plan is small (about 10 requests a minute
and 100 a day, $22 per million characters beyond it), so it is metered locally and cached.

### Orpheus vs Gemini, measured on this project's free accounts (2 December 2026)

Same Biology lines (Juicy Tea gossip, Playful Savage sarcasm, wrong-answer reaction, celebration,
explanation), each transcribed back with Groq Whisper to check the words and that no direction
was read aloud. Both engines run in the cloud: the backend used at most 3% of the laptop's CPU and
about 180 MB of RAM during an Expressive lesson.

| | Orpheus (`canopylabs/orpheus-v1-english`, Groq) | Gemini (`gemini-2.5-flash-preview-tts`) |
|---|---|---|
| Time to make a line | 1.1-3.3 s for 6.5-20.6 s of audio | 5.0-10.2 s for 7.6-15.7 s (once 20 s) |
| Words spoken | exactly the script, every clip; directions never read aloud | **added words of its own**: "I see the path to success. You'll nail it." and, after asking for exact words, the false "The nucleus controls the cell, and it does release energy"; "drama" came out as "drums" |
| Reliability | steady | sometimes returned no audio (now retried once) |
| Free limits seen | 100 requests and **3,600 characters per day** (about 4 minutes of speech), 1,200 per minute | hit its per-minute limit after 2 requests |
| In a lesson (Juicy Tea, Expressive) | first sound 1.8-2.5 s, gaps between lines median 57 ms, worst 1.3 s; no browser freezes | not used |

**Selected: Orpheus**, the only one that keeps the tutor's words exactly, and fast. Gemini is kept
as an option but is not recommended for teaching until it can be held to the script.

Limits to know: the free daily allowance covers one or two lesson openings. When it is used up the
voice reports it ("back in about N min"), a running lesson switches once to Smooth mode straight
away (no silent line), and new lessons start in another mode. More acted speech per day needs
Groq's paid Developer tier ($22 per million characters, about 3 cents a lesson), which is a
decision for the account owner.

The first version whispered Juicy Tea's ordinary sentences (`[whisper]` for a "conspiratorial"
delivery), which sounded wrong; she is now an animated, excited storyteller with dramatic hooks.

Samples are in `voice-samples/` (not committed). `python -m app.scripts.voice_samples` regenerates
them for any engine.

## Personality voices

Picked by measuring the same line: median pitch and pitch range (5th-95th percentile).

| Personality | Voice | Median pitch | Range | Pace |
|---|---|---|---|---|
| Supportive friend | af_heart (warm American woman) | 202 Hz | 8.7 st | 0.97 |
| Playful savage | am_fenrir (big, dramatic American man) | 148 Hz | 13.5 st (widest) | 1.08 |
| Juicy tea | af_nicole (soft, close-up American woman) | to re-measure | to re-measure | 1.05, slower for suspense |
| Professional teacher | bf_emma (calm British woman) | 185 Hz | 6.1 st (calmest) | 0.94 |
| Exam focused | bm_george (measured British man) | 140 Hz | 10.7 st | 1.04 |

Juicy tea used af_sarah (190 Hz), which sat between af_heart (202 Hz) and bf_emma (185 Hz):
three women within 20 Hz who sounded alike. It now uses af_nicole, whose soft, close-to-the-mic
delivery ("come here, listen to this") differs in timbre and style, not only pitch. No two
personalities now share gender, accent and speaking style. Nicole's pitch and range were not
measured here (the cloud test machine has no Kokoro model): measure them on the laptop with the
same line as the others and fill in the table, and listen to all five side by side.

Voice, personality, character, style and pace are independent choices. Previews use the same
request as the lesson.

### Natural and Smooth modes

**Your tutor → Voice** offers two modes:

* **Natural**: the backend's voice (Kokoro on this computer). Lifelike, needs a moment per line.
* **Smooth**: the browser's own voice. Instant and light. Each personality gets a different
  installed speaker where the browser has enough English voices (by gender and accent:
  friend = American woman, professional = British woman, gossip = another woman, savage =
  American man, exam = British man, e.g. Zira / Hazel / Susan / David / George on Windows),
  with the personality's own rate and pitch. A voice the student picks in the list wins.

The mode is fixed when the first line of the lesson is said and only the student changes it: a
natural voice that becomes available later doesn't take over, and a natural line that fails is
shown as text with reading time instead of being read by a different voice. After two failures
in a row the control bar says so and suggests Smooth mode.

The settings show what is really speaking, for the selected personality, e.g.
`Voice: Nicole · Provider: Kokoro · Status: Active` (Active only after a clip has played;
otherwise Ready or Preparing), or
`Voice: Microsoft Zira · Provider: Browser fallback · Status: Active · Reason: local synthesis
unavailable`. The browser voice named is the one the player will use, chosen by the same function.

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

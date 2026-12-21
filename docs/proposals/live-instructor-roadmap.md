# Live AI instructor — roadmap (L01, L03, L05)

| | |
|---|---|
| Status | **Plan only — nothing on this page is implemented yet** |
| Owner | Aiman (student instructor) |
| Builds on | P02 sessions/messages, P03 browser voice, P04 whiteboard + visual registry |

The target is a live one-to-one lesson: continuous two-way voice, the student can interrupt,
and the AI writes, graphs and draws in step with what it says, and can look at what the student
drew. P01–P04 deliver the foundation; this page plans the next three Linear items.

## What exists today vs. planned

| Capability | Today (implemented) | Planned |
|---|---|---|
| Voice | Push-to-talk browser speech-to-text; read-aloud of whole replies (P03) | Continuous duplex audio with barge-in (L01) |
| AI reply | One request/response per question, structured JSON (P02) | Streamed reply, spoken as it arrives (L01) |
| Board | Written steps, highlights, clear; Next/Previous reveal (P04) | Steps revealed in time with speech (L03) |
| Graphs/diagrams | Student Graph view with sliders + animation; renderer ready for AI `plot_function`/`draw_geometry` (P04) | AI sends them after the [contract proposal](whiteboard-visual-actions.md) is approved |
| Student input | Typed/spoken text; annotations stored but not interpreted (P04) | AI reads a snapshot of the board/annotations (L05) |

## L01 — full-duplex real-time audio sessions

**Goal:** talk naturally; the student can interrupt; first audio within ~1 s of the student
finishing.

1. **Transport:** WebSocket `GET /api/v1/instructor/sessions/{id}/live` (new contract, own PR).
   Messages: `audio.in` (16 kHz PCM/Opus chunks), `transcript.partial|final`, `reply.delta`,
   `audio.out`, `board.action`, `control` (`interrupt`, `end`).
2. **Speech-to-text:** streaming STT with server-side VAD (provider chosen by the team; key on the
   backend via `STT_PROVIDER`/`STT_API_KEY`). Browser Web Speech stays as the no-key fallback.
3. **LLM:** stream the instructor reply (Claude streaming). Keep the P02 JSON contract by having the
   model emit *beats* (see L03) so speech and board actions arrive together.
4. **Text-to-speech:** sentence-level streaming TTS (`TTS_PROVIDER`), playing chunk n while n+1
   is synthesised; browser `speechSynthesis` as fallback.
5. **Barge-in:** when VAD detects the student speaking during playback: stop audio immediately,
   cancel the LLM/TTS streams, save the partial reply with an `interrupted` flag, and treat the
   new speech as the next turn (context includes what was already said).
6. **Persistence:** final transcripts and replies still go through the P02 message tables, so
   history, restore and the whiteboard keep working.
7. **Budget/safety:** max session length, idle timeout, per-session token/audio limits; no raw
   audio stored by default.
8. **Done when:** a 5-minute spoken lesson with ≥ 3 interruptions works end to end; median
   time-to-first-audio is measured and reported.

## L03 — speech-synchronised graphing and visual actions

**Goal:** the board moves with the voice ("…so we subtract the equations" as the subtraction
appears).

1. **Beats:** extend the reply format so the model returns an ordered list of beats:
   `{speech: "…", actions: [WhiteboardAction…]}`. Each beat's actions are revealed when its
   speech starts. Stored flattened as today, so P04's board model still rebuilds the board.
2. **Timing source:** TTS word/sentence boundary events (provider marks, or `onboundary` in the
   browser); fallback estimate from characters/second.
3. **Player:** a small scheduler in the lesson room driving the existing `upTo` reveal position
   (P04's AIBoard is already controlled), and `plot_function.animate` for parameter sweeps.
4. **Pause/resume:** "pause and explain the highlighted part" pauses audio + reveal, asks a
   follow-up with the highlighted item's key as context, then resumes.
5. **Reduced motion:** reveal without animation; sweeps replaced by before/after states.
6. **Done when:** a recorded lesson shows each action appearing within ~300 ms of its sentence.

## L05 — student multimodal input interpretation

**Goal:** "Look at what I drew and tell me where I went wrong."

1. **Snapshot:** render the current board view + the student's annotation layer to PNG in the
   browser (SVG → canvas), plus structured context: visible AI items, typed working, question id.
2. **Endpoint:** `POST /api/v1/instructor/sessions/{id}/board-snapshots` (new contract) → the
   reply is a normal instructor message (text, speech_text, whiteboard actions such as
   `highlight` on the step in question).
3. **Model:** Claude vision with the image and context; the prompt asks for the step that looks
   wrong and a hint, not the answer; low confidence must say "I can't read this clearly".
4. **Scope limits:** printed-style maths and simple diagrams first; no claims of reliable
   handwriting recognition; never grade from an image alone (P13 remains the checker).
5. **Privacy:** snapshots are sent only when the student presses the button; not stored unless
   the team approves retention.
6. **Done when:** on a test set of drawn working for the seeded topic, the AI points to the right
   step in most cases and declines gracefully on unreadable input (measured, reported).

## Order of work

1. Get the visual-actions contract approved and wired into P02 replies (small, unblocks L03).
2. L01 transport + streaming reply + barge-in (largest piece).
3. L03 beats and synchronised reveal on top of L01.
4. L05 snapshots once the board and live session are stable.

# Adaptive AI tutor — engine and frontend integration contract

| | |
|---|---|
| Owner | Aiman (student instructor) |
| Code | `backend/app/domains/tutor/`, contracts in `backend/app/contracts/tutor.py` |
| Tests | `backend/tests/test_tutor_lesson.py` (API, end to end), `backend/tests/test_tutor_engine.py` |
| Fixtures | `contracts/fixtures/tutor/*.json` (generated from a real lesson run) |
| Needs an API key? | **No.** Works offline; Groq (free tier) or a local Ollama make the wording more natural |

## What it does

The tutor is a **teaching engine**, not a chatbot. For every student message it decides the next
move deterministically and only then (optionally) asks a language model to phrase the reaction in
the chosen personality.

```
student message ──► intent (answer / hint / "explain differently" / question / ready ...)
                ──► assess answer: SymPy-exact check + misconception simulation
                ──► update mastery (Bayesian knowledge tracing) and learning memory
                ──► choose move: teach · worked example · feedback · hint 1-3 · reteach
                    in a new style · worked step · next unit · complete
                ──► compose: checked content as interleaved beats (speak a line → write it
                    on the board) + question
                ──► narrate: the personality tells every beat (LLM, checked; or built-in)
                ──► always end with await_input
```

Per unit the lesson follows **explore → worked example → try it** (the Save My Exams / Alt
Academy pattern): explain one idea and wait; on "ok" solve a fresh example line by line on the
board; then ask the student a new question and wait.

### First lesson: simultaneous equations (6 units)

| Unit | Check question | Misconceptions detected |
|---|---|---|
| What a solution means | Is (x, y) a solution of both? (yes/no) | checks only one equation |
| Eliminate by adding | Add the equations — what do you get? | sign error, inconsistent operation, wrong operation |
| Back-substitution | Given x, find y | sign error moving a term, stops at x |
| Eliminate by subtracting | Subtract (with negative terms) | sign error with negatives, inconsistent operation |
| Scaling an equation | Multiply every term by k | **partial scaling** (which term was missed), wrong multiplier |
| Solve from start to finish | x = ?, y = ? | incomplete solution, swapped values, fits one equation, sign error / partial scaling (by simulating the mistake on the same numbers) |

Questions are generated with integer solutions at three difficulty levels; difficulty follows
mastery and pace. Answers are parsed from free text and speech ("I got 2x = 14", "x is 3 and y
is minus 1", "3 and 1"). The answer key never leaves the server.

### Adaptation rules (engine.py)

| Situation | Move |
|---|---|
| Correct, mastery ≥ threshold | `praise_advance` → explore next unit |
| Correct, not yet mastered | `praise_practice` → new question, difficulty adapts |
| Partially correct | `targeted_feedback` naming what is right and what is missing, same question |
| Incorrect, 1st / 2nd time | `targeted_feedback` + misconception + hint level 1 / 2, same question |
| Incorrect 3 times, or hint ladder exhausted | `worked_step` on that question, re-teach in an untried style, fresh easier question |
| "hint", "I'm stuck", "I don't know" | `hint` (levels 1 → 2 → 3) |
| "explain it differently", "I don't get it", "show me a graph" | `reteach` with the next teaching style, then re-ask |
| Side question ("why do we add?") | `answer_question`, then re-ask |
| "slow down" / "too easy" | pace preference changes thresholds, difficulty and whether worked examples are shown |

Mastery threshold: 0.85 (0.80 for quick, 0.90 for students needing more time). Hints reduce the
credit of a correct answer. Maximum 5 questions per unit before moving on (flagged to the teacher).

## Personalities

`GET /api/v1/instructor/tutor/catalog` lists them with a sample line and TTS hints:
`supportive_friend`, `playful_savage`, `juicy_gossip`, `professional_teacher`, `exam_focused`.

Personalities tell the **whole turn**, not just the opening (`narration.py`, `delivery.py`):

* One model call per turn retells every teaching beat in character. LaTeX is swapped for tokens
  first, so the model never sees or writes maths. Questions, choices, hints and answer keys are
  never model-written.
* Each retelling is checked against its own sentence: key terms, acronyms, diagram names and most
  content words kept; no key term from another beat; numbers, amounts ("most of the reactions"),
  negations and opposites unchanged; no invented mark allocations; not a copy; asks nothing. A beat
  that fails is told with the checked sentence plus the personality's own lines, on its own.
* With no model, every beat is told that second way, so personalities still differ offline.
  The added lines are transitions, not padding: an opener leads into a block (never naming the
  part about to be drawn), a short link carries a long explanation from one drawing to the next
  (intensity 3 only), and a tail lands the block (intensity 2 and 3). A lesson opens greeting →
  hook → "here's the plan" → first idea → example → question; nothing is asked before it is taught.
* The model is told its lines are one continuous telling: lines marked `continues` carry on with a
  transition instead of restarting, re-greeting or repeating a catchphrase.
* Tone, gesture and pauses (`SpeakEvent.pause_after_ms`) also come from the personality.

These are strict word checks, not proof of meaning: a fluent but slightly loose comparison can
pass. The board always shows the checked content.

Personality is independent of the avatar, the voice and the teaching style (`step_by_step`, `visual`, `analogy`,
`socratic`, `exam_technique`).

`intensity` 1–3 changes behaviour, not only wording:

| | 1 subtle | 2 expressive | 3 full |
|---|---|---|---|
| Character lines | opener per block, plainest lead-ins | + tails | + links inside long explanations, boldest reactions |
| Voice tone | neutral on teaching beats | personality tones | personality tones |
| Gestures | calm only (no celebrate/think) | personality gestures, hand stays on the board while drawing | personality gestures even while drawing |
| Pauses | ×0.4 | ×1 | ×1.6, plus a beat of suspense inside explanations |
| Model prompt | "teach first, light touch" | "one character moment per line" | "big reactions, running storylines, dramatic timing" |

Juicy tea (`juicy_gossip`) tells the lesson as a running gossip story ("Girl, you need to hear
this. So there's this queen called the nucleus..."); Playful savage reacts dramatically with playful
sarcasm aimed at the mistake; Supportive best friend stays warm. Spoken analogies are allowed, but
the board is never model-written, so it always keeps the curriculum terms.

**Mild language (18+ opt-in).** `TutorPreferences.mild_language` is `false` by default, which is
school-safe: any swearing is rejected. When a student turns on "Allow mild language (18+)",
Playful savage and Juicy tea may use an occasional "damn", "hell" or "crap" (intensity 2+ in
reactions, intensity 3 in tails), and model retellings may too. It is only ever about the
situation or the mistake: `safety.is_unsafe_output(text, mild_language=True)` still rejects strong
profanity, slurs, put-downs, and any mild swear word within a few words of "you"/"your".

Safety (`safety.py`) is enforced in code, not just in the prompt: model text with put-downs,
profanity or the pending answer is rejected and replaced with built-in wording; custom
instructions that ask for insults, swearing, answers or "ignore previous instructions" are
dropped (`custom_instructions_adjusted: true`). Savage/gossip modes tease the *mistake*, never the
student.

## API (all under `/api/v1`)

| Method | Path | Purpose |
|---|---|---|
| POST | `/instructor/sessions` | Start. `mode` defaults to `"adaptive"`; optional `preferences`. The response already contains the tutor's opening message. `mode: "chat"` keeps the original P02 free chat. |
| POST | `/instructor/sessions/{id}/messages` | Student turn (text or voice transcript). Same contract as P02, plus `instructor_message.tutor`. |
| GET | `/instructor/sessions/{id}` | History; every adaptive instructor message has `tutor`; the session has `mode` and `tutor` state. |
| GET | `/instructor/sessions/{id}/tutor` | `TutorSessionState`: units with mastery/status, pending question, pace, style. |
| PATCH | `/instructor/sessions/{id}/tutor` | Change personality, teaching style, intensity, pace, custom instructions mid-lesson. |
| GET | `/instructor/tutor/catalog` | Personalities + teaching styles for the picker. |
| GET | `/students/{student_id}/topics/{topic_id}/learning-memory` | `StudentLearningMemory`. |
| GET | `/teacher/classes/{class_id}/topics/{topic_id}/learning-signals?teacher_id=` | Virtual TA: who needs attention and why. |

All additions are backward compatible: new optional fields only, new tables only (no reseed).

## Frontend contract: playing a turn

`ChatMessage.tutor.events` is an ordered timeline. Play it top to bottom:

| Event | Fields | What the classroom should do |
|---|---|---|
| `feedback` | `verdict`, `misconception{label}` | Tick/cross/half state on the answer; optional misconception chip |
| `speak` | `beat`, `text`, `speech_text`, `tone`, `gesture`, `pause_after_ms` | Show `text` (KaTeX), say `speech_text`, play `gesture` on the avatar |
| `write_board` | `beat`, `action_id`, `gesture: write` | Reveal `whiteboard_actions[action_id]` **while** that beat's speech plays (avatar writing arm) |
| `highlight` | `beat`, `action_id`, `gesture: point` | Reveal the highlight action (avatar points at its target) |
| `plot_graph` / `draw_diagram` | `beat`, `action_id` | Reveal the `plot_function` / `draw_geometry` action (already rendered by `visuals/registry.tsx`) |
| `clear_board` | `action_id` | Clear before a new example |
| `give_hint` | `level` 1-3, `text`, `speech_text` | Hint styling (the text is also in a `speak` beat) |
| `ask_question` | `question` (`prompt`, `answer_format`, `choices`, `answer_example`, `variables`) | Render `question.interaction.kind` (below) on the board |
| `await_input` | `question_id`, `suggestions`, `placeholder` | Stop talking; show quick-reply chips (`suggestions`); enable mic/text |

Rules: board events belong to the most recent `speak` with the same `beat`. Every adaptive turn
ends with exactly one `await_input`. Unknown event types and gestures must be ignored.
`gesture` values: `idle, wave, explain, write, point, think, celebrate, encourage, listen`.
`TutorTurn.stage`: `explore | worked_example | try_it | feedback | recap` — useful for a progress
strip ("Explore → Example → Your turn"). `unit_index` / `unit_count` / `mastery` drive a lesson
progress bar.

Clients that ignore `tutor` still work: `text`, `speech_text` and `whiteboard_actions` contain
the whole turn (this is how the current lesson room shows it today).

Quick replies to send back verbatim: "Give me a hint", "Explain it differently", "I don't know",
"Got it, show me an example", "I already know this".

## Answering on the board

`TutorQuestion.interaction` says how to answer: `choice`, `true_false`, `number`, `equation`,
`values`, `short_text`, `label_diagram` (click a lettered part of `visual`) or `graph_point` (click
a point on `visual`). It never contains the answer: diagram parts have neutral ids and letters, and
graphs leave out the crossing point. Null means derive it from `answer_format`.

Send the answer as the message `text` **with `question_id`**. The engine then treats it as an
answer (requests such as "I don't know" still work), and answers `409 conflict` with
`details.reason = "stale_question"` if the lesson has moved on, so a repeated click or a second tab
is never marked twice. Re-read the session and carry on.

The classroom (`frontend/src/features/student/classroom/`) shows board, tutor, subtitles, question
and transcript in one viewport from one `useClassroom`. Full screen and the question split
re-arrange the same elements; nothing is re-mounted (same session, question id, board and
playback).

* **Subtitles** (`subtitle-bar.tsx` `Captions`): over the bottom centre of the live board, clear of
  the tutor, on a plain semi-transparent white strip (no blur) with dark text. Fixed height, one or
  two lines: the turn player splits long sentences into cues of at most ~96 characters
  (`captionsOf`) and shows the cue being said. Only while the tutor talks; the full transcript is
  in its own panel.
* **Controls** (`ControlBar`) under the board: status, say again, wait / continue, next, skip,
  voice on/off, microphone. In full screen the ask box joins them (text, microphone, Send); the
  transcript opens over the board on request.
* **Microphone**: what is heard appears in the ask box as it is heard; a spoken question is never
  sent automatically in the classroom, the student reviews it and presses Send.
* **Split screen**: while a question waits (after the tutor finishes presenting), the board and
  tutor take the left and the question takes the right (`AnswerDock layout="panel"`) with large
  options and inputs. On phones the question goes under the board. Answered, the board takes the
  full width again. Works the same in full screen.

## Speech

See [speech.md](speech.md). `GET /instructor/speech/catalog`, `POST /instructor/speech` (WAV).

## Learning memory and teacher integration

Per (student, topic): unit mastery, misconceptions (count, examples, resolved after 2 later
correct answers), last 20 incorrect answers with diagnosis, pace (response time, attempts),
teaching-style effectiveness (which re-explanation style was followed by a correct answer),
hints, alternative-explanation requests, sessions. New sessions start from remembered mastery
(secure units are skipped) and the style that helped most.

Teacher side, through existing endpoints plus one new one:

* `GET /students/{id}/topics/{topic}/evidence` (P15) now includes tutor-detected misconceptions
  (`tutor_occurrences`) and `mastery` (`method: "bkt_tutor"`).
* `GET /classes/{id}/topics/{topic}/insights` (P15) counts tutor misconceptions per class
  (`affected_student_ids`, `tutor_occurrences`, `students_with_tutor_activity`) — the existing
  Insights screen and "assign revision" flow pick these up unchanged.
* `GET /teacher/classes/{id}/topics/{topic}/learning-signals` (Virtual TA): per student a status
  (`needs_attention | progressing | secure | not_started`), a plain-English headline, weak units,
  active misconceptions and struggle signals (repeated misconception, stuck on a question, unit
  not mastered, many re-explanation requests). Built only from stored evidence — no model call.
* A revision lesson opened from an assignment (`assignment_id`, `focus_misconception_id`) starts
  at the unit that targets that misconception and marks the assignment in progress / completed.

## Providers (free first)

| Capability | Prototype choice | Notes |
|---|---|---|
| Teaching decisions, checking, memory | Built in (SymPy, rules, BKT) | No key, deterministic, tested |
| Tutor wording (LLM) | none → built-in lines; `LLM_PROVIDER=groq` (free tier); `LLM_PROVIDER=ollama` (local, free, `LLM_MODEL=llama3.1:8b` or `qwen2.5:7b`); `openai_compatible` for LM Studio / llama.cpp; `anthropic` optional | Any failure (no key, rate limit, timeout, unsafe or answer-revealing text) falls back to built-in wording for that turn: `tutor.rendered_by` says which |
| Speech-to-text | Browser Web Speech (existing P03) | Groq Whisper is already wired for teacher recordings; local whisper.cpp is a future option |
| Text-to-speech | `TTS_PROVIDER=kokoro` (local, free, optional) or any OpenAI-compatible speech server; otherwise browser `speechSynthesis` | Falls back to the browser's voice whenever it is missing, slow or failing. See speech.md |

## Running it with no login and no key

```bash
npm run setup
npm run dev:backend   # http://localhost:8000
npm run dev:frontend  # http://localhost:3000/student → Continue learning → Start lesson
```

Nothing here needs a ChatGPT/Claude account. For hosting a public demo without login, the
frontend can go on any static/Next host (e.g. Vercel free tier) and the FastAPI backend on a free
Python host (e.g. Render, Railway, Fly.io); set `NEXT_PUBLIC_API_BASE_URL` and `CORS_ORIGINS`.

## Layered figures and correction turns

In the authored cell lesson, the first `draw_figure` has `ref: "cell"`. Later actions use
`layer_of_ref: "cell"` to add cytoplasm, the nucleus and mitochondria. On the wire, each action
has its own `action_id` and each layer's `layer_of` contains the first action's ID. Resolve that
ID within the same instructor message. Merge parts by part ID, keeping the base figure's title.
The coordinate box is 10 by 7 with y increasing upwards.

Reveal each action when its `draw_diagram` event is reached, alongside the `speak` event for that
beat. The active label is the tutor's pointing target. The backend can already be waiting for
an answer while the browser is still presenting the explanation. Show the student's turn when
presentation finishes or is skipped. After refresh, restore the board and pending question from
the stored session without replaying the opening.

For the movement question, “the nucleus, because it controls the cell” records
`misc_cell_nucleus_energy`. The response acknowledges the correct part, draws the mitochondrion
and nucleus in that order, and points to the movement and respiration rule. Use the new
`awaiting_question_id` for the heart-muscle check. Class insights and individual topic evidence
include this misconception even when practice attempts are zero. `tutor_occurrences` counts the
observations made during tutor answers and is already included in `occurrences`.

## Revision notes on the board

Blueprint lessons (authored, planned by the model, or built from the curriculum) write organised
notes while the tutor talks. A `write_text` action may carry `style: "heading" | "bullet"`.

* Intro: the hook, then "Here's the plan" is said while the board writes **Today's lesson** with
  the numbered parts (concept titles).
* Each concept, on its fresh board: its title as a heading, then one bullet per `key_points` entry
  (`Concept.key_points`, up to 5, at most 110 characters each). Bullet *i* is written in the same
  beat as the *i*-th drawing or line, so "Nucleus: contains DNA..." appears while the nucleus is
  drawn and explained. Re-explanations add nothing to the notes, so they are never duplicated.
* End: the board is cleared and gets **Recap** with short bullets (the recap's own lines, else
  each concept's first key point).

Key points are curriculum wording only (definitions, key terms, comparisons, exam points): the
tutor may speak an analogy, but the board keeps the correct terms. The language model never
rewrites board items; retellings only change spoken words. The curriculum fallback takes its
points from the concept descriptions; the planner asks for 2-4 and drops any that are too long.
The maths pack keeps its worked steps.

## Lesson plan and teaching state machine (FYP-22)

The engine runs each lesson as a state machine (INTRO → per part EXPLAIN → DEMONSTRATE → ASK →
WAIT_FOR_ANSWER → EVALUATE → REMEDIATE_OR_ADVANCE → … → RECAP). The plan is that state machine
read back for people (`app/domains/tutor/plan.py`):

* **Start from an objective.** `LessonContext.objective_id` (validated: it must exist and belong
  to the topic, else 404 / 422). Without `lesson_id`, the lesson whose `objective_ids` include it
  is chosen; if none does, the planner is asked to plan a lesson around that objective. The
  objective is echoed in the session's context and marked `focus` in the plan.
* **`TutorSessionState.plan`** (`GET /instructor/sessions/{id}/tutor`, and on the session):
  `objectives`, `source` (`authored` / `generated` / `curriculum` / `topic_pack`),
  `fallback_reason`, `steps` (intro, each part with explain / demonstrate / check phases marked
  `done` / `current` / `upcoming` / `skipped`, recap) and `resume_at` in words.
* **Teaches without per-step prompting.** Start runs intro → plan → explain → example → question
  in one turn; every checked answer moves the plan on (advance, remediate, re-explain) and the next
  part is taught in the same reply.
* **Resumes at the saved state.** Everything lives in `tutor_session_states`; a new server process
  restores the same part, phase and question.
* **Observable failure.** A planned lesson that can't be used falls back to the curriculum lesson
  and says why in `fallback_reason`: no model configured, model unavailable (error type), invalid
  JSON, wrong shape, or failed validation. The classroom shows it in the plan.
* **Long sessions.** Only the last 4 messages go to the model; a "lesson so far" digest (each
  part's status, right answers, recurring mistakes, re-explanations) goes with every turn, so an
  early mistake is still known twenty turns later.

In the classroom, **Lesson plan** in the header opens the plan: objectives (today's focus
starred), each part's explain → example → check ticks, and where the lesson carries on.

Demo: open the cell lesson, press Start, open **Lesson plan** (part 1 current, Check ●). Answer
"the nucleus, because it controls the cell" and reopen it (still part 1, re-taught). Answer
correctly until part 2 is current. Restart the backend and reload: the same question and plan come
back. Tests: `backend/tests/test_tutor_plan.py`,
`frontend/src/features/student/classroom/__tests__/lesson-plan.test.tsx`.

## Saved lessons, transcripts and continuity (FYP-27)

Lessons are saved as they happen (messages with board actions, each turn, the engine state). The
notebook reads them back for the student who owns them (`app/domains/instructor/notebook.py`):

| Endpoint | What it returns |
|---|---|
| `GET /instructor/students/{student_id}/lessons` | Saved adaptive lessons, most recently active first: title, topic, status, parts done, where it resumes, whether there are own notes |
| `GET /instructor/sessions/{id}/review?student_id=` | The notebook: board notes merged into sections (headings and bullets; worked lines per part for maths), a summary (mastered, worth another look, answers right, the mistakes fixed with feedback and the right idea), the plan, the transcript, own notes |
| `PUT /instructor/sessions/{id}/my-notes` | Save the student's own notes (up to 5,000 characters; new table `student_lesson_notes`) |
| `GET /instructor/sessions/{id}?student_id=` | Restore a session for that student only |

* **No cross-user leaks.** Another student's session gets the same 404 as a session that doesn't
  exist (so ids can't be probed), for the notebook, own notes and restore. The demo has no login
  yet, so this is an ownership check on the student id sent, not authentication (S02).
* **No spoilers.** A mistake on a question that is still open shows no model answer until the
  student has moved past it.
* **Resume anywhere.** `/student/lesson/{lesson}?session={id}` reopens that session at the exact
  part and question (rebuilding its board) on a browser that has never seen it, and remembers it.
  Lessons saved before this change still list and open.
* **In the app:** the home page's "Continue where you left off" resumes the lesson in progress, and
  "Continue learning" shows one card per lesson (progress, where it resumes, Resume, Revision
  notes; earlier attempts are tucked under it). `/student/notes/{id}` is the notebook: notes in
  the board's handwriting, how it went, mistakes fixed, own notes saved as you type (kept in the
  browser until the server has them, with Try again), the plan and the transcript, plus Download
  (Markdown) and Print (only the notebook is printed). **Notes** in the classroom header opens it.

Demo: start the cell lesson, answer "the nucleus, because it controls the cell", then answer the
next question. Open **Notes**: the board notes, the corrected mistake with the right idea, and
type your own notes (watch "Saved"). Go home: the lesson card shows Part 1 of 3. Open the Resume
link in a private window: the same question and board come back. Tests:
`backend/tests/test_notebook.py`, `frontend/src/features/student/notebook/__tests__/`.

## Interrupting the tutor (FYP-21)

A student can cut in at any time, typing or talking, and the tutor behaves like a teacher who
was interrupted: it stops at once, deals with it, then picks up where it left off.

* **Stopping.** Typing in the ask box while the tutor talks pauses it straight away. In
  **Hands-free** (control bar) the microphone stays open while the tutor speaks; as soon as two
  or more words are heard that aren't the tutor's own line (its voice coming back through the
  speakers is filtered out), it stops mid-sentence.
* **Playback words never reach the server.** "wait", "carry on", "say that again" while a turn
  plays pause, resume or repeat it locally (`classroom/interruption.ts`).
* **The cut-in.** Anything else is sent with `StudentMessageRequest.interruption`
  (`{message_id, beat}`: the turn and the beat being said). The server only accepts it for the
  latest tutor turn, or the turn a side answer leads back into; anything else is stale and the
  message is handled normally (`TutorTurn.interruption` is then null).
* **Dealing with it.** Before the turn has asked its question, nothing said is marked as an
  answer to a question the student hasn't heard. A side question is answered (by the model, or
  without one from the lesson's own checked sentences, never invented), a pace change ("slower")
  is applied, a comment is acknowledged, each in the personality's words, ending with its own
  "back to where we were" line. `TutorTurn.resumes` = `{message_id, beat}`.
* **Carrying on, nothing stale.** After that reply, the classroom plays the interrupted turn from
  the beat that was cut, not from the start. Until then its unseen board items and transcript lines
  stay hidden. If the cut-in changed the lesson (an answer once the question was heard, "explain
  it differently", skip), `resumes` is null and the old turn is not replayed. Cutting into the
  side answer, or into the resumed turn, keeps the place.
* **Fallback to text.** If the microphone is blocked, missing or speech recognition loses its
  connection, Hands-free switches itself off and says so ("You can type instead"). A voice line
  that can't be played is shown as text (see speech.md).
* **Latency.** The control bar shows the time from the student's words (or Send) to the tutor's
  first word of the reply ("Replied in 1.4 s").
* Interruptions are recorded as `interruption` learning events.

Demo: start the cell lesson; while it is drawing the cell, type "wait, what is DNA?" and press
Send. The tutor stops, answers from the lesson, says "Okay, back to where we were." and carries
on from the sentence that was cut; the parts not yet drawn appear only then. Type "wait" while it
talks (it pauses with no reply), then "carry on". With Hands-free on (Chrome or Edge), just start
talking while it speaks. Tests: `backend/tests/test_tutor_interruptions.py`,
`frontend/src/features/student/classroom/__tests__/interruption.test.ts` and the "cutting in"
section of `classroom.test.tsx`.

Not streaming: replies are produced whole and voiced clip by clip (Kokoro) or by the browser, so
"full duplex" here means listening while speaking and cutting in, not streamed audio both ways.

## Voice, text and board input in one lesson (FYP-25)

Students can ask by typing, by speaking, through the answer widgets, or by marking the board, all
in the same lesson. Every input is recorded as the same `StudentAction`
(`app/contracts/student_actions.py`), and the tutor's language model receives that same object
(`student_action` in the message it is sent), so it always knows how a message came in.

| Field | Meaning |
|---|---|
| `modality` | `text`, `voice`, `board` (a marked board item) or `widget` (an answer widget) |
| `intent` | how the engine read it (`ask_question`, `answer`, `slow_down`, ...) |
| `question_id`, `interruption` | the question answered; the tutor turn cut into (FYP-21) |
| `board` | the item marked: `message_id`, `action_id`, `gesture` (`circle` / `underline` / `highlight` / `tap`), `confidence`, `interpreted`, `text` |
| `client_at`, `received_at` | when the student acted (device clock) and when the server got it |

`GET /instructor/sessions/{id}/actions?student_id=` lists them, oldest first, for the session's
own student only (404 otherwise). Stored in the new `student_actions` table.

**Asking about the board.** On the live board, circle, underline or highlight a line or drawing
with the pen or highlighter, or press **Ask about the board** and tap it. A card asks "Explain
this", "Why?" or "Give me an example" about it; the tutor stops while the card is open (cancel and
it carries on), and asking while it talks is a cut-in that resumes afterwards (FYP-21).

* **Only when sure.** `whiteboard/board-marks.ts` reads the gesture (a closed loop, a flat line
  under text, a highlighter stroke; anything else is just a note) and scores each board item; a
  close second lowers the confidence. Below 0.6 the card says "I'm not sure which line you marked.
  Tap the one you mean" instead of guessing. The server checks again: a reference below 0.6, to an
  item that isn't on that message's board, or to another session is recorded but not interpreted,
  and the tutor asks the student to tap the line. It is never marked as an answer.
* **Answered about the item.** The item's own words (text, maths, or a drawing's title and all its
  labels) go to the model; without a model the answer comes from the lesson's own sentences,
  explaining the item rather than reading it back ("You marked “Cell membrane: ...”. The outer line
  is the cell membrane, which controls what goes in and out.").
* A circle drawn to ask is removed once used; notes and doodles stay.

Demo: in the cell lesson, choose the pen and circle the bullet "Nucleus: contains DNA..."; the card
names it; press **Explain this**. Circle two lines at once: it asks you to tap one. Open
`/api/v1/instructor/sessions/{id}/actions?student_id=stu_demo_ali` to see the typed, spoken,
widget and board actions side by side. Tests: `backend/tests/test_student_actions.py`,
`frontend/src/features/student/whiteboard/__tests__/board-marks.test.ts`, the "asking about the
board" tests in `teaching-board.test.tsx` and `classroom.test.tsx`.

## Known limits

* Coverage varies by topic. Simultaneous equations has a dedicated pack and several lessons have
  authored blueprints, including the cell lesson. Other lessons can use generated blueprints or
  curriculum-based explanations and checks.
* Without a language model, side questions draw on the unit's teaching notes.
* English–Urdu mode adds authored Urdu concept explanations in the five supported lessons. Questions and grading stay in English. Urdu audio availability depends on the browser.

## Reproducing classroom acceptance checks

Use the student classroom with a seeded development database. The settings are under **Your tutor**.

| Check | Steps | Expected result |
|---|---|---|
| Diagram replay | Start the nucleus and mitochondria lesson. Let the opening finish. Replay it, then pause while a label is drawn. | Membrane, cytoplasm, nucleus and mitochondria appear in the same order. Pausing holds the drawing and question. |
| Graph and equation replay | Start simultaneous equations with Visual selected. Replay the opening graph. Continue to elimination by addition, replay the worked equations, then reload at the question. | The plotted lines and equations reappear with their spoken beats. Reload restores the board and pending question. |
| Pace and style | At a Biology checkpoint choose Slower, pause, continue and ask “explain it differently”. Switch to Faster and repeat. Choose Visual or Exam technique for the next unit. | Slower includes a worked example with the re-explanation. Faster returns to the question after the concept explanation. The pending question survives both changes. |
| Optional character | While speaking, use Hide tutor character in the header. At a question, choose an answer and show the character again before submitting. | Speech and the board continue while hidden. The choice remains selected and the tutor grades it once on submission. |
| Bilingual maths | Under Voice choose English + اردو. Start or replay a simultaneous-equations explanation. Switch back to English and replay it. | The Urdu concept explanation appears before the original question. English replay omits the Urdu line. Board operations, question ID and grading stay the same. |
| Language fallback | Try bilingual playback with no Urdu voice available, then try a unit without an Urdu explanation. | A supported unit displays its Urdu line for reading. A unit without an authored translation continues in English. |

The 2D characters use local SVG assets. The 3D renderer uses a same-origin iframe and WebGL.
Animation comes from lesson events and approximate speech timing or audio level. It does not use
a camera, face tracking, or a recording of the learner. Visibility is a browser preference.
Hiding the character also removes its board renderer. Browser speech can use a device or network
voice. Voice input and backend narration are separate, optional features. For distribution,
track rights to any replacement character or voice assets and the optional speech dependencies
listed in `docs/speech.md`.

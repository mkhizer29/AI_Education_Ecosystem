# Student features — Aiman (P01–P05)

Pages live in `src/app/student/`; everything else for the student area lives here. Call the
backend only through `@/lib/api/client` and use types from `@/lib/api/types`.

Three screens inside the app frame (`ui/student-shell.tsx`, used by `app/student/layout.tsx`):

| Route | Screen |
|---|---|
| `/student?topic=` | Home — choose course and topic, see objectives, open a lesson or practice |
| `/student/lesson/[lessonId]` | Lesson room — teaching board + AI instructor (tabs on phones) |
| `/student/practice?topic=` → `/student/practice/[questionId]` | Practice list → question |

Theme: shared "Aurora" brand (violet-indigo + warm gold on an airy canvas, night aurora hero panels), Plus Jakarta Sans, art-tile stickers and gentle motion; follows the OS light/dark setting
(`student.css` redefines the shared tokens inside `.student-theme`; all motion respects
`prefers-reduced-motion`).

```
home/student-home.tsx  Home screen
lesson/lesson-room.tsx Lesson room (+ LessonRoute reading the URL param)
classroom/            building blocks shared by the screens
  curriculum-picker.tsx board → qualification → subject → topic selects (GET /curriculum/catalog)
  teaching-board.tsx    central board: lesson summary + step-by-step worked examples
                        (GET /curriculum/lessons/{id}); P04 adds whiteboard actions + annotations
  conversation-panel.tsx AI instructor chat on /instructor/* (P02) with voice in and out (P03)
  practice-list.tsx     topic questions linking into practice (GET /curriculum/topics/{id}/questions)
whiteboard/           P04 — AI board + student annotations (reusable in P05)
  board-model.ts        whiteboard_actions -> ordered ops -> board state (message-scoped IDs)
  ai-board.tsx          renders the AI working with Previous / Next / Show all
  annotations.ts        pure stroke model: add, erase, undo, clear, sessionStorage helpers
  use-annotations.ts    annotation state for one surface, saved per storage key
  annotation-layer.tsx  SVG drawing layer (Pointer Events, board units 1000 wide)
  board-toolbar.tsx     Read / Pen / Highlighter / Eraser, colours, Undo, Clear my notes
  graph-lab.tsx         "Graph" board view: student types functions, sliders, animate
  visuals/              renderer registry for structured visuals (add new types here)
    expression.ts       safe maths parser/evaluator (syntax tree; no eval / Function)
    graph.tsx           SVG function plot (grid, axes, asymptote-safe sampling)
    plot-card.tsx       plot + parameter sliders + "Animate a" (reduced-motion aware)
    geometry.tsx        points, segments, polygons, circles, right-angle markers
    registry.tsx        plot_function / draw_geometry: validate spec -> render
voice/                P03 — browser speech, no API keys
  speech-recognition.ts Web Speech API wrapper: one push-to-talk question -> one final transcript
  speech-synthesis.ts   speechSynthesis player: one message at a time, English voice, chunking
  spoken-text.ts        what to read aloud: the reply's speech_text (LaTeX is never read out)
  use-speech-*.ts       React hooks; cancel listening/playback on unmount (lesson change)
  voice-controls.tsx    Speak button, read-aloud switch, status line for every voice state
  read-aloud-preference.ts  per-browser on/off setting (off by default)
practice/              P05 — exam-style practice workspace
  practice-home.tsx     /student/practice — the topic's questions
  practice-entry.tsx    /student/practice/[questionId] — the workspace (question, working,
                        rough board, hints, progress, completion summary)
  practice-parts.tsx    step cards (4 verdicts), step composer, hint panel
  use-practice-attempt.ts  P13–P15 practice endpoints; server attempt is the source of truth
  use-practice-annotations.ts  P04 strokes saved via PUT …/annotations (debounced, stale-safe)
  practice-annotations.ts  stroke <-> Annotation mapping ("stroke-v1" data payload)
  plain-math.ts         preview LaTeX + format tips for typed steps (display only)
lib/
  use-api-query.ts      tiny read hook: loading / success / error (ApiError) + reload
  curriculum.ts         curriculum hooks + catalog helpers
  use-lesson-session.ts start session / send message against the instructor contract
ui/
  math.tsx              KaTeX rendering: <MathExpr latex> and <MathText text> (inline $...$)
  states.tsx            loading skeletons, error/501 notices, empty states, "Coming in Pxx" tag
  stickers.tsx          decorative tilted sticker badges (aria-hidden)
  student-shell.tsx     app frame: frosted-glass sidebar (Home, AI Tutor, Practice), top bar on phones
student.css           theme tokens, wide layout, board dot-grid, motion
```

Unfinished backends are shown honestly: a `501 not_implemented` or `503 ai_not_configured`
renders as a "not built yet" / "not configured" notice, never as fake content.

## Whiteboard (P04)

- **One session, two views:** `LessonWorkspace` (lesson room) owns the single
  `useLessonSession`; the conversation and the whiteboard read the same messages.
- **AI board:** each instructor message's `whiteboard_actions` (`write_math`, `write_text`,
  `highlight`, `clear`) become ordered operations keyed `message_id:action_id`, because action
  IDs repeat between replies. Highlights only target items from their own reply; `clear` wipes
  AI content only. Replaying the same history gives the same board, so a restored session
  rebuilds exactly. A new reply's steps appear one at a time (first one straight away).
- **Views:** "Live board" (AI working of this session) and "Worked example" (curriculum,
  works with no AI key). A new reply switches to the live board.
- **Annotations:** separate SVG layer; strokes stored in board units (1000 wide, y in the same
  units) so they stay aligned on resize. Read mode lets clicks and scrolling pass through;
  drawing modes disable touch scrolling on the board only. Eraser removes only student
  strokes; one drag is one undo step.
- **Storage:** `sessionStorage` (survives refresh in the same tab), keyed by student, lesson,
  view and — for the live board — the instructor session, so "Start over" gives a clean live
  board. Nothing is sent to the server.
- **Graphs and diagrams:** the **Graph** view lets the student plot up to three functions,
  drag parameter sliders and animate a parameter. The AI board can already render
  `plot_function` and `draw_geometry` actions through `visuals/registry.tsx`, but the backend
  can't send them until the team approves
  [the contract proposal](../../../../docs/proposals/whiteboard-visual-actions.md).
- **Implemented vs planned:** full-duplex voice, speech-synchronised board actions and AI
  interpretation of student drawings are **not implemented** — see
  [the live instructor roadmap](../../../../docs/proposals/live-instructor-roadmap.md).

## Practice (P05)

- **Backend:** Kabeer's practice engine (P13 SymPy step checker, P14 rule-based hints, P15
  attempts). No AI key needed. The browser never checks maths or writes hints itself; on a
  backend without P13–P15 (501) the page says so instead of inventing results.
- **Attempts:** started deliberately ("Start practising"); the attempt ID is remembered per
  student + question (+ assignment) so a refresh resumes it from the server. Completed attempts
  open read-only with a summary; "Practise again" starts a new attempt.
- **Steps:** typed in the plain format (`2x + y = 10`, `x = 3, y = 1`), with a preview and
  format tips. An incorrect or unreadable step is retried at the same `step_index` (earlier
  tries stay visible); the server rejects skipping ahead. One request at a time.
- **Verdicts:** correct / incorrect (with feedback, common mistake, "Hint for this step") /
  uncertain (not marked wrong) / unsupported (format help) — each with an icon and words.
- **Hints:** "Get a hint" (`step_id: null`) or a repair hint for an incorrect step; the server
  picks the level (1 Idea, 2 Guidance, 3 Next step) and returns 409 when a ladder is used up.
- **Annotations:** P04 tools over the question and on a rough-working board, saved to the
  attempt with `PUT …/annotations` after a short pause; stale responses are ignored and a
  failed save shows "Drawing not saved" with Retry.
- **AI tutor:** "Ask the AI tutor about this question" opens the lesson room with
  `LessonContext.question_id` (student-safe question only).

## Voice (P03)

- **Speech-to-text:** the browser's Web Speech API (`SpeechRecognition`, or
  `webkitSpeechRecognition` in Chromium/Safari). Expected to work in Chrome and Edge (desktop and
  Android) and Safari (macOS/iOS). Firefox doesn't support it: the Speak button is disabled with
  an explanation and typing keeps working. The page must be on `localhost` or HTTPS.
- **Text-to-speech:** the browser's `speechSynthesis`, reading the reply's `speech_text`.
  Available in all current major browsers; the voices depend on the device.
- **Flow:** Speak → words appear live → the final transcript goes into the message box → it is
  sent after 3 seconds with `input_mode: "voice"` (editing it or pressing Cancel lets the
  student review it first) → same P02 endpoint and history as typed questions.
- **Privacy:** recognition is done by the browser's speech service, not this app. Chrome and
  Edge typically send the audio to Google / Microsoft servers; Safari may use Apple's servers or
  the device. This app never records or stores audio; only the final text reaches our backend.
  The microphone is open only from pressing Speak until that one question ends.
- **Tests:** `npm test` (Vitest + jsdom; browser speech APIs are faked in
  `voice/__tests__/fakes.ts`). Real microphone/voice behaviour still needs a manual browser check.

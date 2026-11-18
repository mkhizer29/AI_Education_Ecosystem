# Student features — Aiman (P01–P05)

Pages live in `src/app/student/`; everything else for the student area lives here. Call the
backend only through `@/lib/api/client` and use types from `@/lib/api/types`.

Three screens inside the app frame (`ui/student-shell.tsx`, used by `app/student/layout.tsx`):

| Route | Screen |
|---|---|
| `/student?topic=` | Home — choose course and topic, see objectives, open a lesson or practice |
| `/student/lesson/[lessonId]` | Lesson room — teaching board + AI instructor (tabs on phones) |
| `/student/practice?topic=` → `/student/practice/[questionId]` | Practice list → question |

Theme: teal + sunny yellow on warm paper, Lexend font, stickers and gentle motion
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
voice/                P03 — browser speech, no API keys
  speech-recognition.ts Web Speech API wrapper: one push-to-talk question -> one final transcript
  speech-synthesis.ts   speechSynthesis player: one message at a time, English voice, chunking
  spoken-text.ts        what to read aloud: the reply's speech_text (LaTeX is never read out)
  use-speech-*.ts       React hooks; cancel listening/playback on unmount (lesson change)
  voice-controls.tsx    Speak button, read-aloud switch, status line for every voice state
  read-aloud-preference.ts  per-browser on/off setting (off by default)
practice/
  practice-home.tsx     /student/practice — the topic's questions
  practice-entry.tsx    /student/practice/[questionId] — question view; workspace is P05
lib/
  use-api-query.ts      tiny read hook: loading / success / error (ApiError) + reload
  curriculum.ts         curriculum hooks + catalog helpers
  use-lesson-session.ts start session / send message against the instructor contract
ui/
  math.tsx              KaTeX rendering: <MathExpr latex> and <MathText text> (inline $...$)
  states.tsx            loading skeletons, error/501 notices, empty states, "Coming in Pxx" tag
  stickers.tsx          decorative tilted sticker badges (aria-hidden)
  student-shell.tsx     app frame: dark-teal sidebar (Home, AI Tutor, Practice), top bar on phones
student.css           theme tokens, wide layout, board dot-grid, motion
```

Unfinished backends are shown honestly: a `501 not_implemented` or `503 ai_not_configured`
renders as a "not built yet" / "not configured" notice, never as fake content.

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

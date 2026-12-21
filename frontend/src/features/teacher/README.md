# Teacher Virtual TA — Khizer (P06–P10)

The teacher workspace UI (P06), recording upload (P07), processing (P08), Virtual TA (P09) and
teaching feedback with the teacher side of class insights and revision (P10). Routes live in `src/app/teacher/`; everything else is here.

```
components/   shell (sidebar, mobile drawer, top bar), cards, buttons, badges, tabs, fields,
              ApiNotice / QueryView (honest API states), evidence chips, 3D-style illustrations
lib/          teacher-api.ts (every backend call), use-api-query / use-api-mutation,
              api-problem.ts (501/503/network/422 classification), sample-preview.ts,
              teacher-context.tsx (acting teacher, class, topic, catalog), format.ts
dashboard/    overview: hero, stats, recent recordings, insights, quick actions
recordings/   list + filters (?recording= deep link), detail + status timeline,
              upload form (real progress, cancel) + validation
library/      content library (T01): list, search, document detail and editing, upload;
              library-state.ts = labels, deep links, URL filters
analysis/     Summary · Transcript · Coverage · Feedback panels (evidence chips jump to the transcript);
              feedback-state.ts = Feedback tab rules (generate once, poll, topic mismatch)
assistant/    Virtual TA: everything (library-chat.tsx, T02) or one lesson (ta-chat.tsx, P09),
              both on chat-frame.tsx; library-answer-state.ts = disclosures, source links, scope
insights/     class weaknesses, student table, student detail, teaching ↔ practice card;
              teaching-links.ts = joins lesson concepts with P15 misconceptions
assignments/  revision form (review → confirm → P15) + list; assignment-state.ts = prefill,
              validation and the exact CreateRevisionAssignmentRequest body
settings/     profile, sample preview, backend health, live feature availability
demo/         SAMPLE data, typed against the contracts (preview only — see below)
```

## API boundaries

All calls go through `lib/teacher-api.ts`, which uses the shared typed client. When an endpoint
ships, the UI lights up with no frontend change, because the contracts are already final.

Uploads use `uploadRecording()`, which sends the multipart body through the typed client with an
XHR-based `fetch` so the form can show real upload progress and cancel; errors still go through
`unwrap()`. File rules live in `recordings/upload-validation.ts` and must match the backend
(`backend/app/domains/teacher/recording_service.py`). Unit tests: `npm test` in `frontend/`.

Processing (P08): `recordings/processing-state.ts` holds the pure rules (when to poll, what is
available, which action to offer), `use-polled-recording.ts` follows the real status, and
`ProcessControl` (in `recording-detail.tsx`) is the only place that starts processing. The UI
never sets a status locally. See `docs/teacher-processing.md`.

| UI | Endpoint | Owner | Status |
|---|---|---|---|
| Recordings list, upload, detail | `GET/POST /teacher/recordings`, `GET …/{id}` | P07 Khizer | **live** |
| Process / retry, live status | `POST …/{id}/process`, polling `GET …/{id}` | P08 Khizer | **live** |
| Transcript, summary | `GET …/transcript`, `GET …/summary` | P08 Khizer | **live** |
| Virtual TA (per-recording chat, evidence links) | `POST …/questions` | P09 Khizer | **live** |
| Lesson plan and coverage | `…/plan`, `…/coverage`, `POST …/coverage/generate` | T03 Khizer | **live** |
| Teaching feedback (generate once, stored) | `GET …/feedback`, `POST …/feedback/generate` | P10 Khizer | **live** |
| Content library: search, upload, details, files | `/teacher/library/*` | T01 Khizer | **live** |
| Virtual TA over everything | `POST /teacher/library/questions` | T02 Khizer | **live** |
| Class roster | `GET /classes/{id}` → falls back to `/dev/identities` | P15 Kabeer | 501 (fallback is real seeded data) |
| Class insights, student evidence, attempts | `/classes/{id}/topics/{t}/insights`, `/students/…` | P15 Kabeer | 501 |
| Assignments list / create | `GET/POST /assignments` | P15 Kabeer | 501 |
| Curriculum, identities, health | `/curriculum/*`, `/dev/identities`, `/health` | — | live |

## Sample data rules

`demo/sample-data.ts` is shown **only** when an endpoint returns 501 **and** the teacher has turned
on "Sample preview" (top bar or Settings). Every such view carries a dashed *Sample data* badge.
Actions (upload, process, ask, assign) always hit the real backend and show its real response.
Delete a sample entry once its endpoint is implemented.

## Conventions

- Fetch with `useApiQuery(key, fetcher, { sample })` and render with `<QueryView>`. Use
  `useApiMutation` for writes. Never swallow errors: show `<ApiNotice>`.
- Types come from `@/lib/api/types` (generated). Don't redefine contract shapes.
- Palette: shared AI Learn "Aurora" brand tokens (`brand-*` violet-indigo, `sun-*` gold accent, `canvas`, `paper`, `line`, `night`, `ink`, `ink-muted`, `ink-soft`) and surfaces (`aurora`, `glass`, `card-hover`, `bg-brand-gradient`, `text-gradient`) from `app/globals.css`; Plus Jakarta Sans via `font-display` / `font-teacher`
  (see `globals.css` and `app/teacher/layout.tsx`). Light theme only.
- Animations use `motion-safe:` so reduced-motion users get a static UI.

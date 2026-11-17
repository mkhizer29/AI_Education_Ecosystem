# Student features — Aiman (P01–P05)

Pages live in `src/app/student/`; everything else for the student area lives here. Call the
backend only through `@/lib/api/client` and use types from `@/lib/api/types`.

```
classroom/            P01 — the /student classroom
  classroom.tsx         orchestrator: URL state (?topic=&lesson=), data loading, layout
  curriculum-picker.tsx board → qualification → subject → topic selects (GET /curriculum/catalog)
  lesson-sidebar.tsx    lessons, objectives and key ideas (GET /curriculum/topics/{id})
  teaching-board.tsx    central board: lesson summary + step-by-step worked examples
                        (GET /curriculum/lessons/{id}); P04 adds whiteboard actions + annotations
  conversation-panel.tsx AI instructor chat on /instructor/* (P02 backend); voice slots for P03
  practice-list.tsx     topic questions linking into practice (GET /curriculum/topics/{id}/questions)
practice/
  practice-entry.tsx    /student/practice/[questionId] — question view; workspace is P05
lib/
  use-api-query.ts      tiny read hook: loading / success / error (ApiError) + reload
  curriculum.ts         curriculum hooks + catalog helpers
  use-lesson-session.ts start session / send message against the instructor contract
ui/
  math.tsx              KaTeX rendering: <MathExpr latex> and <MathText text> (inline $...$)
  states.tsx            loading skeletons, error/501 notices, empty states, "Coming in Pxx" tag
student.css           wide classroom layout, board dot-grid, step animation
```

Unfinished backends are shown honestly: a `501 not_implemented` or `503 ai_not_configured`
renders as a "not built yet" / "not configured" notice, never as fake content.

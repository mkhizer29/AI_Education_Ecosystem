# Architecture (prototype foundation)

## Overview

```
┌──────────────────────── Browser (Next.js 16, React 19, Tailwind 4) ───────────────────────┐
│  /student  (Aiman)               /teacher  (Khizer)               shared: layout, nav     │
│  src/app/student, features/student   src/app/teacher, features/teacher                   │
│                     └──────────── @/lib/api/client (openapi-fetch) ───────────┘           │
│                                    types generated from contracts/openapi.json            │
└───────────────────────────────────────────┬───────────────────────────────────────────────┘
                                            │ HTTP/JSON  /api/v1/*
┌───────────────────────────────────────────┴──── FastAPI (Python 3.11+) ───────────────────┐
│  app/api/router.py  →  registers domain routers, common error responses                   │
│  ┌ domains/instructor ┐  ┌ domains/teacher ┐  ┌ domains/learning ─────────────────────┐   │
│  │ sessions, messages │  │ recordings,     │  │ curriculum (✅), practice: attempts,   │   │
│  │ (Aiman, P02)       │  │ transcript, Q&A,│  │ steps, hints; progress: evidence,     │   │
│  └────────────────────┘  │ feedback        │  │ class insights, assignments (Kabeer)  │   │
│                          │ (Khizer, P07–10)│  └───────────────────────────────────────┘   │
│                          └─────────────────┘                                              │
│  app/contracts  (Pydantic — single source of truth for every payload)                     │
│  app/core       (settings, errors, logging, AI-config checks)                             │
│  app/db         (SQLAlchemy models per domain, session, seed loader)                      │
└───────────────┬───────────────────────────────┬───────────────────────────────────────────┘
                │                               │
       SQLite  backend/data/app.db     Files  backend/data/uploads/      AI providers (TBD,
       (seeded from backend/seed/)                                       optional at startup)
```

## Key decisions

| Decision | Choice | Why |
|---|---|---|
| Repo layout | One monorepo: `frontend/`, `backend/`, `contracts/`, `docs/`, `scripts/` | Contracts and both apps change together in one PR. |
| Frontend | Next.js App Router + TypeScript + Tailwind; no component library | Requested; keeps dependencies minimal. |
| Backend | FastAPI + Pydantic v2, sync SQLAlchemy 2.0 | Python is needed for SymPy-based step checking (P13) and most AI SDKs. |
| Database | SQLite file, `create_all` at startup, JSON seed files | Zero infrastructure for a 1–2 day sprint. SQLAlchemy keeps a later move to PostgreSQL (S02) a config change plus migrations. |
| Contracts | Pydantic models → OpenAPI → generated TS types (`openapi-typescript`) + typed client (`openapi-fetch`) | One definition; drift is caught by tests and CI instead of at integration time. |
| Placeholders | Real routes with final request/response models returning `501` + owning issue | Frontends can integrate against the true shape now; nothing pretends to be AI. |
| AI providers | Not chosen; generic `LLM_*`, `STT_*`, `TTS_*` settings + `require_*` helpers | App runs without keys; provider choice is a team decision. |
| Identity | Seeded users, IDs passed explicitly, `/dev/identities` | Login is S01 (post-prototype). |
| Real-time | Plain request/response + polling | Full-duplex voice and event streams are M2 (L01/L03). |

## Request lifecycle

1. Browser calls `api.GET/POST(...)` → `unwrap()` returns typed data or throws `ApiError`.
2. FastAPI validates path/query/body against the contract (422 `validation_error` if invalid).
3. The domain router calls its service; services read/write via a `Session` from `get_db`.
4. Errors anywhere raise `AppError` (or are caught by the global handler) and leave as the
   standard `{"error": {...}}` envelope.
5. `RequestLoggingMiddleware` logs method, path, status and duration.

## Configuration

`backend/app/core/config.py` (`Settings`) reads environment variables and the repo-root `.env`.
The frontend reads `frontend/.env.local`. Every variable is documented in `.env.example` and
`frontend/.env.example`. Tests and the OpenAPI export ignore `.env` entirely.

## The integration loop (P16 target)

```
student lesson (P01–P04) ─► practice attempt (P05 → P13 check → P14 hint) ─► stored steps/hints (P15)
        ▲                                                                          │
        │ assignment target: lesson/practice                                       ▼
revision assignment (P15) ◄── teacher assigns (P10) ◄── class insights by misconception (P15)
                                            ▲
recording upload (P07) ─► transcript + summary (P08) ─► TA Q&A (P09) / teaching feedback (P10)
              (topic_id links the lesson to the same curriculum IDs as the student evidence)
```

## Deliberately not built yet

LLM conversation, speech, transcription, step checking, hints, attempts/assignment storage,
teacher dashboard, auth, migrations, background job queue, WebSockets, Docker. Each belongs to a
Linear issue (see [team-workflow.md](team-workflow.md)).

## Known extension points

- **PostgreSQL:** set `DATABASE_URL` and add Alembic before the first schema change that must
  preserve data (S02).
- **Background processing (P08):** start with FastAPI `BackgroundTasks`; move to a queue only if
  needed.
- **Whiteboard protocol (L03):** add new `WhiteboardAction` types; clients ignore unknown ones.
- **Auth (S01):** replace explicit `student_id`/`teacher_id` with the authenticated principal and
  remove `/dev/*` in production (already disabled when `APP_ENV=production`).

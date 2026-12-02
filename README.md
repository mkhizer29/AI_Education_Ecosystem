# AI Education Ecosystem

Final Year Project (Aiman · Khizer · Kabeer): an **AI instructor for students** and a
**virtual teaching assistant for teachers**, connected by a **shared learning-intelligence
engine**. This repository currently contains the **prototype foundation** (M1 bootstrap): a
runnable frontend and backend, shared API contracts, seed data and team workflow. Product
features are delivered by the Linear issues P01–P16.

| Doc | Contents |
|---|---|
| [docs/api-contracts.md](docs/api-contracts.md) | Every endpoint, payload, ID and error — the cross-team agreement |
| [docs/architecture.md](docs/architecture.md) | Structure, technology decisions, integration loop |
| [docs/team-workflow.md](docs/team-workflow.md) | Who works where, branches, contract changes, PRs |
| [docs/adaptive-tutor.md](docs/adaptive-tutor.md) | Adaptive AI tutor: teaching engine, personalities, tutor events contract for the classroom/avatar, learning memory, teacher signals |
| [docs/operations.md](docs/operations.md) | Reliability, security tests, system health, alerts and the regression check (S07) |
| [docs/teacher-library.md](docs/teacher-library.md) | Teaching content library (T01) and Q&A across it (T02): formats, search, limits, test steps |
| [docs/teacher-coverage.md](docs/teacher-coverage.md) | Lesson coverage (T03): planned objectives compared with a recording |
| [docs/teacher-processing.md](docs/teacher-processing.md) | Lesson transcription and summaries (P08): Groq keys, FFmpeg, limits, troubleshooting |

## Requirements

- **Node.js 20.9+** (22 LTS recommended) and npm
- **Python 3.11+** (3.12 recommended)
- Git. No Docker, database server or AI keys are needed to run the foundation.

## Quick start

```bash
git clone https://github.com/mkhizer29/AI_Education_Ecosystem.git
cd AI_Education_Ecosystem
npm run setup            # creates backend/.venv, installs deps, writes .env files, seeds SQLite
```

Then, in two terminals:

```bash
npm run dev:backend      # FastAPI on http://localhost:8000  (Swagger UI: /docs)
npm run dev:frontend     # Next.js on http://localhost:3000
```

Open:

| URL | What you should see |
|---|---|
| <http://localhost:3000/student> | Student area: Learn (course + lessons), lesson room with AI instructor and voice, Practice |
| <http://localhost:3000/teacher> | Teacher placeholder (P06–P10) + live backend connection panel |
| <http://localhost:8000/api/v1/health> | `{"status": "ok", "database": "ok", ...}` |
| <http://localhost:8000/api/v1/curriculum/topics/topic_simultaneous_linear_equations> | Seeded sample topic |
| <http://localhost:8000/api/v1/curriculum/questions/q_sle_001> | Seeded sample question |
| <http://localhost:8000/docs> | Interactive API reference |

### Manual setup (if you prefer not to use `npm run setup`)

Windows (PowerShell):

```powershell
Copy-Item .env.example .env; Copy-Item frontend\.env.example frontend\.env.local
cd backend
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m app.db.seed
.\.venv\Scripts\python.exe -m app            # starts the API
# new terminal:
cd frontend; npm ci; npm run dev
```

macOS / Linux:

```bash
cp .env.example .env && cp frontend/.env.example frontend/.env.local
cd backend && python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-dev.txt
.venv/bin/python -m app.db.seed
.venv/bin/python -m app                       # starts the API
# new terminal:
cd frontend && npm ci && npm run dev
```

## Everyday commands (run from the repo root)

| Command | Does |
|---|---|
| `npm run dev:backend` / `npm run dev:frontend` | Start the API (auto-reload) / web app |
| `npm run seed` | Reset the local SQLite DB to the seed data (deletes local data) |
| `npm run test:backend` | Backend tests (API, placeholders, contract fixtures, OpenAPI snapshot) |
| `npm run lint:backend` / `npm run format:backend` | Ruff lint/format check / auto-fix |
| `npm run contracts:sync` | After changing a Pydantic contract: regenerate OpenAPI + TS types |
| `npm --prefix frontend test` | Frontend unit tests (Vitest) |
| `npm run test:load` | Load test on its own temporary backend (no real data, no AI keys) |
| `npm run check` | Everything CI runs (`-- --quick` skips the production build) |

## Repository layout

```
backend/
  app/
    api/            router registration, health, shared dependencies
    contracts/      Pydantic API contracts — single source of truth
    core/           settings, error envelope, logging, AI-config checks
    db/             SQLAlchemy models (per domain), session, seed loader
    domains/
      instructor/   Aiman   (P02)       — lesson sessions + AI conversation ✅
      teacher/      Khizer  (P07–P10)   — recordings, transcripts, Virtual TA, feedback ✅
      learning/     Kabeer  (P12–P15)   — curriculum, practice, progress ✅
      dev/          seeded identities (development only)
  seed/             sample curriculum + demo users (JSON)
  tests/
contracts/
  openapi.json      generated from backend contracts (do not edit)
  fixtures/         example payloads, validated in tests
frontend/
  src/app/          routes: /, /student, /teacher
  src/features/     student/ and teacher/ feature code
  src/lib/api/      typed client + generated schema.d.ts + type aliases
docs/               contracts, architecture, team workflow
scripts/            cross-platform setup/check helpers
```

## Configuration

All variables are documented in [`.env.example`](.env.example) (backend) and
[`frontend/.env.example`](frontend/.env.example). The app starts without any AI keys;
`/api/v1/health` shows which providers are configured, and AI-dependent endpoints return
`503 ai_not_configured` until keys are set. A ChatGPT/Claude subscription does not provide API
keys — those come from the provider's developer console.

## Status

| Area | State |
|---|---|
| Health, curriculum read API, dev identities | ✅ implemented |
| Adaptive tutor: one-concept-at-a-time teaching, answer checking + misconception diagnosis, personalities, learning memory, Virtual TA learning signals | ✅ implemented — works with no API key; Groq or local Ollama for natural wording ([docs/adaptive-tutor.md](docs/adaptive-tutor.md)) |
| Student classroom, AI teaching conversation, voice, whiteboard, practice (P01–P05) | ✅ implemented — AI conversation on Groq (default, free tier) or Anthropic (see `.env.example`) |
| Practice engine (step checking, hints, attempts) and learning progress (P13–P15) | ✅ implemented |
| Teacher dashboard, recordings, transcription, Virtual TA, teaching feedback (P06–P10) | ✅ implemented — Groq free tier |

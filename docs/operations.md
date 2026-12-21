# Operations: reliability, security, correctness, observability (S07, FYP-64)

Owner: Khizer. How to see whether the system is healthy, what to do when it isn't, and how to check
that nothing broke.

## Regression check (reproducible)

Run from the repo root. On Windows use a path that starts with a capital `C:\` (Vitest finds no
tests from `c:\`).

| Command | Checks | Needs |
|---|---|---|
| `npm run check` | Everything CI runs, including the suites below | nothing |
| `npm run test:load` | 20 people for 20 s (`-- --users 60 --seconds 30` for more) | nothing: starts its own backend with a temporary database and no AI keys |

| Suite (`backend/tests/`) | Protects |
|---|---|
| `test_observability.py` | Request IDs, safe errors, timings, AI records, status page, every alert rule |
| `test_security_regression.py` | Who can see what, hostile IDs and bodies on **every** endpoint, leaks, headers, CORS, limits |
| `test_recovery.py` | Failed transcription and AI calls, restarts, slow providers, parallel use |
| `test_math_regression.py` | Step checker and tutor questions against independent exact arithmetic (seeded), refused input |

The load test fails on any 5xx, any unexpected answer, or if the slowest 5% take over 3 seconds.

## System health

**Teacher → Settings → System health** (`/teacher/settings/system`), from `GET /api/v1/ops/status`:
alerts with what to do, request speed and errors (last hour, since the server started), AI calls,
tokens, time and estimated cost (7 days), background jobs and their failure reasons, and the state of
the database, storage, AI providers and FFmpeg. Aggregates only: no names, IDs of people, content,
prompts or keys.

With `APP_ENV=production` the endpoint needs the `X-Ops-Token` header to equal `OPS_TOKEN`; without
`OPS_TOKEN` it doesn't exist. (The page has no login yet, so it shows "Not found" in production until
S01.)

**Cost.** Every AI call is recorded (`ai_calls`: feature, model, duration, tokens or audio length,
outcome, request ID), kept 30 days, written by a background thread so calls never wait for it. Prices
come from `AI_PRICE_*` in `.env`; they are 0 by default because the project uses the free tier.
*Held back* means the app itself didn't send a call, to stay inside the free limit.

## Tracing

Every response has `X-Request-ID`, and every log line it caused starts with it, including background
jobs and AI calls: `2026-12-01 10:00:00 WARNING [3f9a1c2b7d4e4b0a] app.telemetry: AI call failed …`.
Server errors in the teacher area show the code. To follow a request, search the log for it. Query
strings, bodies, prompts and keys are never logged.

## Alerts

Checked every minute and on the page. Logged once when they start (`ALERT …`) and end
(`ALERT ENDED …`).

| Code | When | What to do |
|---|---|---|
| `database_unreachable` | The database doesn't answer | Check `DATABASE_URL`, the file and its permissions |
| `storage_unavailable` / `low_disk_space` | Upload folder missing / under 1 GB free | Check `FILE_STORAGE_DIR` / free space |
| `server_errors` | At least 2% of 20+ requests gave an unexpected error | Find `Unhandled error` in the log |
| `slow_responses` | Slowest 5% of ordinary requests over 3 s (AI and uploads don't count) | See *Slowest requests* |
| `ai_auth_failed` | The provider rejected the key | Fix the key in `.env`, restart |
| `ai_failures` | At least 30% of 5+ AI calls failed | Wait a minute; check the provider's status page |
| `ai_budget` | 90% of the tokens per minute used | Wait a minute |
| `stuck_jobs` | A job without progress for 30 minutes | Restart the backend, then Retry |
| `failed_jobs` | 3 or more failed jobs in 24 hours | Open the items and use Retry |

## What happens when something fails

| Failure | Result |
|---|---|
| Transcription or summary fails | `failed` with a reason; the file (and transcript, if made) is kept; Retry continues |
| Virtual TA, feedback or library answer fails | 503 with a reason and when to retry; nothing is stored |
| Coverage report fails | `failed`; the previous report is kept; unusable AI output is retried once |
| Student tutor's AI fails | The lesson continues with built-in wording |
| The server restarts during a job | The job is marked interrupted and can be retried |
| The database is busy | The write waits up to 15 s, then 503 `database_busy` (try again) |
| Any unexpected error | Safe 500 with a request ID, readable by the browser; details only in the log |

Writes never stay open while waiting for an AI provider. If you add a feature that calls one, finish
the AI call first and write afterwards (`test_recovery.py` shows how this is tested).

## Security: what is enforced, and what is not yet

Enforced and tested: another teacher gets the same 404 as for something missing (library, plans,
coverage, questions); students can't use each other's sessions or assignments; teachers can't write
into another's class; files are checked by content and stored under server-made names; JSON bodies over
5 MB are refused; only `CORS_ORIGINS` may read answers; `nosniff`, `DENY` framing and `no-referrer`
headers; maths input is never run as code; answer keys never leave the server; `/dev/*` doesn't exist in
production.

**Not yet (waiting for S01 login and S03 permissions):** IDs are sent by the client and not verified, so
this is not safe for real users. Some older reads need no owner at all; they are listed in
`KNOWN_OPEN_UNTIL_LOGIN` in `test_security_regression.py`, and a test fails if that list grows or
shrinks unnoticed. Tests of real sign-in belong to S01.

## Backups

Stop the backend, then copy `backend/data/app.db` and `backend/data/uploads/`.

## Limits

- Request timings are in memory: they restart with the server and cover at most 5,000 requests.
- One backend process (background jobs and the free-tier pacer are in-process).
- Alerts are shown and logged, not emailed.
- The load test measures this machine without AI calls; a real deployment needs its own run.

# Prototype integration notes

`integration/prototype` combines the three module branches with normal merge commits:

| Module | Branch | Owner |
|---|---|---|
| Student AI Instructor (P01–P05) | `feat/p01-student-classroom` | Aiman |
| Teacher Virtual TA (P06–P10) | `feat/teacher-virtual-ta-mvp` | Khizer |
| Learning Intelligence (P11–P15) | `feat/p13-p15-learning-engine` | Kabeer |

## One AI configuration for both modules

The student instructor originally supported only Anthropic, while the teacher module uses
Groq's free tier. Integration added `GroqTeachingModel` to
`backend/app/domains/instructor/llm.py` (Aiman's module; please review):

- `LLM_PROVIDER=groq`, `LLM_MODEL=openai/gpt-oss-20b` (the defaults in `.env.example`) now power
  both the student instructor and the teacher Virtual TA with one key.
- It implements the existing `TeachingModel.generate(system, messages)` interface, so the
  service, prompts, reply validation and whiteboard actions are unchanged. Output uses Groq strict
  JSON-schema mode with the instructor's own `REPLY_SCHEMA`, and the session's message history is
  sent as chat turns.
- It shares the process-wide free-tier pacer with the teacher module (same Groq model and key),
  so the two modules can't jointly exceed the free tier. Interactive requests fail fast with
  `503 service_unavailable` (`reason: rate_limited`, `retry_after_seconds`) instead of hanging.
- If a long conversation would not fit Groq's 8K tokens/minute budget, the oldest turns are left
  out of that request (they stay stored and visible). The latest student message is always sent.
- Errors map to the same codes as the Anthropic adapter: `invalid_api_key`,
  `model_unavailable`, `rate_limited`, `timeout`, `connection`, `bad_response` (Groq rejected
  output that didn't match the schema), `provider_error`. Keys are never logged or returned.
- Anthropic stays available with `LLM_PROVIDER=anthropic`.

Free-tier limit (shared by both modules): roughly two student messages per minute, fewer while
the teacher module is generating summaries or feedback. Busy minutes show "try again shortly".

## Cross-module flow

`backend/tests/test_integration_flow.py` runs the whole chain in one app and one temporary
database: student AI lesson → practice steps checked by the learning engine (hint, misconception)
→ teacher class insights and student evidence → teacher creates a revision assignment → the
student completes it via `assignment_id` → the assignment status becomes `completed` for the
teacher.

Known gaps are listed in PR #6.

# Lesson coverage (T03, FYP-46)

Owner: Khizer. Compares planned objectives with what a recording's transcript shows: where each one
was taught or practised, possible gaps, and where the transcript simply can't tell.

| Part | Code |
|---|---|
| Contracts | `backend/app/contracts/coverage.py`, fixtures in `contracts/fixtures/coverage/` |
| Tables (new only) | `lesson_plans`, `lesson_coverage` (`backend/app/db/models/coverage.py`) |
| Plans, jobs, access | `backend/app/domains/teacher/coverage_service.py` |
| Analysis and status rules | `backend/app/domains/teacher/coverage_analysis.py` |
| UI | *Coverage* tab in Lesson Analysis (`frontend/src/features/teacher/analysis/coverage-*`, `plan-editor.tsx`) |
| Tests | `backend/tests/test_coverage.py`, `frontend/tests/coverage-state.test.mjs` |

## Plan

The teacher's saved plan (curriculum objectives and/or their own words, at most 12), else the
objectives of the recording's topic. Saving an empty plan goes back to the topic's objectives.

## How a report is made

The teacher starts it. It runs in the background, is stored, and reading it never calls the AI. With
an unchanged plan and transcript the stored report is returned. Changing the plan, or generating a
translated transcript view, marks it `stale`. A failed run keeps the earlier report.

1. **Find moments (AI).** Ideas, examples and exercises, each citing lines. The plan is *not* shown:
   in live tests an unrelated plan made the model report no moments, which looked like gaps. Moments
   without clear, cited lines are dropped, as are labels that judge, score or claim absence.
2. **Link (AI proposes, code checks).** A link to an objective or concept is kept only if the moment's
   own words share at least two terms with it, one of them not shared by the other objectives.
3. **Status (code only).**

| Status | When |
|---|---|
| `covered` | A linked example or exercise was found |
| `practice_not_found` | Explained, but no linked example or exercise was found |
| `mentioned` | Its words were said, but no teaching moment was linked |
| `possible_gap` | Nothing found, **and** the transcript is reliable: *suspected missing* |
| `insufficient_evidence` | Nothing found, but the transcript can't show it: *missing evidence* |

A transcript is not reliable when (`transcript.limits`): `little_speech`, `unclear_speech` (over 30%
hard to hear), `long_gaps` (2 minutes or more), `untranslated_speech` (over 30% in Urdu/Hindi script
without an English view), `no_moments_found`, or `different_subject` (topic default plan, at least 3
moments, none related: usually the wrong topic at upload). A plan the teacher wrote is taken at its
word, so `different_subject` doesn't apply to it. An objective that only appears in hard-to-hear
lines is `insufficient_evidence`, with those lines listed but not counted.

Nothing is scored, and nothing says the teacher did not teach something.

Output that breaks the AI's own format is retried once. Cost: one call per transcript part
(~13,000 characters) plus one linking call.

## For C02 (FYP-53)

`LessonCoverageReport.events[]` carry `concept_id` and transcript evidence, and `objectives[]` carry
`objective_id` and `question_ids`, all with the shared curriculum IDs.

## Endpoints

All need the owning `teacher_id`; others get `404`.

| Method | Path | Response |
|---|---|---|
| GET | `/teacher/recordings/{id}/plan?teacher_id=` | `RecordingLessonPlan` |
| PUT | `/teacher/recordings/{id}/plan` | `RecordingLessonPlan` (422 invalid objective, repeated, over 12) |
| GET | `/teacher/recordings/{id}/coverage?teacher_id=` | `LessonCoverage` |
| POST | `/teacher/recordings/{id}/coverage/generate?teacher_id=` | `LessonCoverage` (202 started, 200 up to date, 409 `not_ready` / `no_transcript` / `already_generating`, 503 AI not configured) |

## Manual test

1. Open a processed lesson in **Lesson Analysis → Coverage**. Check the planned objectives.
2. **Compare with my plan**. Each objective gets a status, a reason and clickable moments.
3. A lesson linked to the wrong topic: objectives are *Can't tell* with the reason, not gaps.
4. **Edit plan**, add your own objective, save: the report is marked as out of date. Compare again.
5. Stop the backend during a comparison and start it again: the report says it was interrupted and
   can be retried.

Automated: `npm run check`.

## Limits

- Links need shared words, so an objective written very differently from what was said can be
  *Possible gap* even though it was taught. Use the words you use in class.
- Moments depend on a small free model and can differ between runs. Only what the microphone caught
  is seen.
- A02 (versioned curriculum) doesn't exist yet; objectives come from the seeded topic.

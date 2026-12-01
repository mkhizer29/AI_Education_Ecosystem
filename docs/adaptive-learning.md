# Adaptive learning (A04, A05, A06, C02)

Owner: Kabeer. Builds on the P13–P15 practice engine (`backend/app/domains/learning/`). Every
part is rule-based and deterministic: no AI provider is needed and results are reproducible.

> **Existing local database? Run `npm run seed` once.** New tables are created on startup, but
> the new seed content (prerequisite topic, prerequisite links, `given_equations`) only arrives
> with a reseed. Without it everything still works; A05 just has fewer equations to reason from.

## Curriculum groundwork (minimal A03 slice)

A04–A06 need to know what a concept depends on, so the seed now has:

- `concept_prerequisites` (`Concept.prerequisite_concept_ids`): edges may cross topics; seed
  validation rejects unknown IDs and cycles.
- A prerequisite topic, `topic_linear_equations_one_unknown` (concept
  `concept_leq_inverse_operations`, lesson `lesson_leq_inverse_operations`, questions
  `q_leq_001`/`q_leq_002`, misconception `misc_leq_term_moved_without_sign_change`). Every
  simultaneous-equations concept depends on it; back-substitution also depends on elimination.
- `QuestionReference.given_equations`: each question's equations in `plain` format (validated
  against `final_answer`), the starting point for misconception rules.

The full A03 (cross-board mapping, alternative teaching orders) is still open.

## A05: misconception categorization

Module: `domains/learning/misconception_rules.py` (pure). Called from `submit_step` for every
`incorrect` step; the result is stored in `step_diagnoses` and returned as
`StepCheckResult.diagnosis`.

**How it works.** P13 already knows a step is wrong. A05 replays common systematic mistakes on
what the student was working from (the given equations plus up to 6 earlier correct steps) and
checks whether the step is what that mistake produces. Equations are compared as exact-fraction
coefficient vectors, so it is fast (under 100 ms worst case) and deterministic.

| Rule | Category | Misconception | Example | Confidence |
|---|---|---|---|---|
| seeded known mistake | from the misconception | the seeded one | `3x + 2y = 9` (q_sle_001) | 0.9 |
| `term_moved_without_sign_change` | `inverse_operation` | `misc_leq_term_moved_without_sign_change` (prerequisite) | `3x + 4 = 19` → `3x = 23` | 0.75 |
| `combined_with_sign_error` | `sign_error` | `misc_sle_sign_error_negative_term` | add `2x + y = 7`, `x - y = 2` → `3x + 2y = 9` | 0.75 |
| `different_operation_each_side` | `inconsistent_operation` | `misc_sle_inconsistent_operation` | `3x + 2y = 12`, `x + 2y = 8` → `2x = 20` | 0.75 |
| `scaled_some_terms_only` | `partial_scaling` | `misc_sle_partial_scaling` | `3x - y = 3` → `9x - 3y = 3` | 0.8 |
| `constant_miscalculated` | `calculation_error` | none (arithmetic slip) | `3x = 8` instead of `3x = 9` | 0.6 |

**Deferring instead of guessing.**

- Structural rules match a multiple of their result (the student may have simplified).
  Partial scaling tries many factors, so it must match exactly (up to sign) and must scale at
  least one term with an unknown; sign errors only flip terms with an unknown.
- Several matches: the explanation with the fewest source equations wins (one equation
  manipulated beats two combined). If the simplest explanations disagree → `unclassified`
  with `candidate_misconception_ids`.
- Dividing through is only treated as a valid step for an `a*x = c` equation; otherwise every
  wrong `x = value` would look like an arithmetic slip.
- The two-equation rules are never applied to a bare answer (`x = 9`): with multipliers, some
  combination fits almost any value by coincidence. Sign errors only flip *negative* terms
  with an unknown, as the misconception describes.
- Non-linear steps, and steps nothing explains → `unclassified` with a `deferred_reason`.
  No misconception is recorded, so evidence, insights and mastery are not polluted.

**Prerequisite gaps.** When the matched misconception belongs to another topic (for example
moving a term without changing its sign during back-substitution), `prerequisite_gap` is true
and the misconception shows in that student's evidence for the topic they were practising.

**Confidences** are fixed priors, not measured probabilities. Calibrate them once there are
labelled student attempts (the labelled set in the tests is the starting point).

**Test / demo path.**

```bash
npm run test:backend -- tests/test_misconception_rules.py -v
```

`LABELLED` lists realistic mistakes with the category a teacher would give; `DEFERRED` lists
wrong steps that must not get a label; `test_labelled_set_precision_is_perfect` fails on any
wrong label. Every seeded known mistake must also be reached by the rules on their own.
Manually: start `q_sle_002` in the practice workspace, submit `4x + 4y = 4`, and inspect the
step's `diagnosis` in `GET /api/v1/practice/attempts/{id}` (`inconsistent_operation`).

## A04: diagnostics and mastery estimation

Modules: `domains/learning/mastery.py` (pure BKT and evidence rules) and `mastery_service.py`.

| Method | Path | Response |
|---|---|---|
| GET | `/students/{student_id}/topics/{topic_id}/mastery` | `StudentTopicMastery` |
| GET | `/students/{student_id}/topics/{topic_id}/diagnostic` | `DiagnosticPlan` |

`StudentTopicEvidence.mastery` (P15) is now filled with the topic-level summary (mean P(known)
over the topic's assessed concepts); it stays `null` until there is evidence.

**Model.** Bayesian Knowledge Tracing per concept with textbook defaults (`p_init` 0.3,
`p_transit` 0.15, `p_slip` 0.1, `p_guess` 0.2), returned in `parameters`. The concepts are the
topic's own, then their prerequisites transitively (`is_prerequisite: true`).

**Evidence.** At most one observation per attempt and concept:

| Situation | Observation | `reason` |
|---|---|---|
| A step diagnosed (A05) with a misconception of the concept | incorrect | `misconception` |
| Attempt solved without the level-3 hint, no misconception of the concept | correct | `solved` |
| Solved, but only after the level-3 "explicit next step" hint | incorrect | `solved_with_explicit_hint` |
| Completed without an answer and no misconception explains it | incorrect | `not_solved` |

Unfinished attempts give only their misconceptions; abandoned attempts give nothing; deferred
(`unclassified`) mistakes are never pinned on a concept. A prerequisite misconception made in
a simultaneous-equations question counts against the prerequisite concept.

**Uncertainty and provenance.** Fewer than 3 observations → `uncertain`, whatever P(known)
says; none → `not_assessed`. Every concept lists its `events` (attempt, steps, outcome, reason,
P before/after). Mastery is recomputed from stored attempts on every read and stamped with
`model_version` (`a04-bkt-v1`): changing the model re-derives all history consistently rather
than mixing versions. No snapshot table until reads get slow.

**Diagnostic.** Targets the concepts that are `not_assessed` or `uncertain` and picks the
fewest questions covering them (greedy set cover; ties: least tried, easier, seed order),
prerequisite topics first. Students answer them as normal practice attempts; the resulting
mastery is the concept-level baseline. Targets no question covers are listed in
`uncovered_concept_ids` (a content gap for P12).

**Test / demo path.**

```bash
npm run test:backend -- tests/test_mastery.py -v
```

Manually: `GET /students/stu_demo_ali/topics/topic_simultaneous_linear_equations/diagnostic`,
answer the listed questions in the practice workspace, then read `.../mastery` and follow each
concept's `events`. Fixtures: `contracts/fixtures/learning/student_topic_mastery.json`,
`diagnostic_plan.json`.

## A06: adaptive instructional decision engine

Modules: `domains/learning/instruction_policy.py` (pure policy) and `decision_service.py`.

| Method | Path | Request | Response |
|---|---|---|---|
| POST | `/students/{student_id}/topics/{topic_id}/next-action` | `NextActionRequest` (optional) | `InstructionalDecision` (201, logged) |
| GET | `/students/{student_id}/topics/{topic_id}/decisions` | – | `InstructionalDecisionList` |

**Inputs.** A04 mastery for the topic and its prerequisites, the A05 misconceptions seen in this
topic whose concept is not yet mastered, and the last 6 decisions for the student and topic.

**Policy** (`a06-rules-v1`): ordered rules, first match wins. Concepts are considered
prerequisites first, then weakest first.

| # | Rule | When | Action |
|---|---|---|---|
| 1 | `prerequisite_gap` | prerequisite misconception active, or a prerequisite needs support | `prerequisite_lesson` |
| 2 | `check_prerequisite` | a concept needs support and its prerequisite is unassessed/uncertain | `understanding_check` on the prerequisite |
| 3 | `recurring_misconception` | a misconception seen 2+ times | `worked_example` → `visual_demonstration` → `understanding_check` (gathers the evidence that lets the concept recover) → repeat |
| 4 | `needs_support` | a concept needs support | `explanation` → `analogy` → `visual_demonstration` → `worked_example`, skipping those already tried; then its prerequisite lesson |
| 5 | `assess` | a concept is not assessed / uncertain | `understanding_check` |
| 6 | `consolidate` | a concept is developing | `understanding_check` |
| 7 | `progress` | everything mastered | `topic_progression` (`next_topic_id` if one builds on this topic) |

Decisions carry the material to use (`lesson_id`, `question_ids`) and are stored in
`instructional_decisions` with `inputs` (exactly what the policy saw), `rule`, `reason`,
`policy_version` and `mastery_model_version`, so any decision can be reviewed or replayed.

**Integration.** The policy assumes each decision is carried out before the next request. No
caller uses it yet: wiring it into the instructor's lesson flow is L02 (lesson planner, not
started), owned with the instructor (Aiman).

**Test / demo path.**

```bash
npm run test:backend -- tests/test_instruction_policy.py -v
```

`CONTROLLED` lists a learner state per rule with the expected action. Manually: submit
`3x = 9`, `x = 3`, `3 - y = 2`, `-y = 2 + 3` on `q_sle_001`, then
`POST /students/stu_demo_ali/topics/topic_simultaneous_linear_equations/next-action` →
`prerequisite_lesson` with `lesson_leq_inverse_operations`. Fixture:
`contracts/fixtures/learning/instructional_decision.json`.

## C02: connected teacher and student evidence

Module: `domains/learning/connected_evidence_service.py` (read-only).

| Method | Path | Response |
|---|---|---|
| GET | `/classes/{class_id}/topics/{topic_id}/concept-evidence?teacher_id=` | `ClassConceptEvidence` |

Only the class's own teacher may read it (`403 forbidden` otherwise; `teacher_id` is required
until S01 adds real identity). For each concept of the topic, then its prerequisites:

- **Lesson evidence** from the class's `ready` recordings on the topic or a prerequisite topic:
  - `lesson_summary`: a P08 covered topic that P08 validated against this concept;
  - `teaching_feedback`: a P10 observation that cites a transcript segment a summary tied to
    this concept. The shared segment is the join key, so every link can be checked in the
    transcript. Observations citing no such segment are not attached to any concept.
- **Student evidence** from the enrolled students' practice on the same topics: misconceptions
  (A05, including prerequisite ones on the prerequisite concept) with affected students,
  occurrences, an example step and the number of repair hints asked about them; and every
  student's A04 mastery of the concept.
- **`coverage`**: `taught_students_struggling`, `struggling_without_lesson_evidence`, `taught`
  or `no_evidence`. "Without lesson evidence" means no *processed recording* covers it, not that
  it was never taught.
- **Source preserved:** `curriculum` carries the board, qualification and subject (syllabus code
  and version) the IDs belong to. `recordings_without_concept_links` lists ready recordings
  whose summary matched none of the concepts (possible topic mismatch), or whose stored
  summary/feedback could not be read (skipped and logged rather than failing the response).

This moves the concept join that `frontend/src/features/teacher/insights/teaching-links.ts`
does in the browser (P10) to the server and extends it with feedback, hints, prerequisites and
mastery. Switching the insights page to this endpoint is a frontend change for the teacher area.

**Open: T03.** Planned-objective vs observed coverage and "suspected missing topic vs missing
transcript evidence" come from T03 (Khizer). When it lands, its objective/segment evidence can
be added here as another `source`; nothing in C02 blocks on it.

**Test / demo path.**

```bash
npm run test:backend -- tests/test_concept_evidence.py -v
```

Manually: process a recording for `cls_demo_grade10` linked to the simultaneous-equations
topic, submit `3x + 2y = 9` on `q_sle_001` as a student, then
`GET /classes/cls_demo_grade10/topics/topic_simultaneous_linear_equations/concept-evidence?teacher_id=tch_demo_khan`.
Fixture: `contracts/fixtures/learning/class_concept_evidence.json`.

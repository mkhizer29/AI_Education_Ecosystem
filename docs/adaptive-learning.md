# Adaptive learning (A04, A05, A06, C02)

Owner: Kabeer. Builds on the P13–P15 practice engine (`backend/app/domains/learning/`). Every
part is rule-based and deterministic: no AI provider is needed and results are reproducible.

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

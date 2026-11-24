# Team workflow

## Who works where

| Area | Owner | Linear | Backend | Frontend |
|---|---|---|---|---|
| Student AI instructor | **Aiman** | P01–P05 | `backend/app/domains/instructor/` | `frontend/src/app/student/`, `frontend/src/features/student/` |
| Teacher virtual TA | **Khizer** | P06–P10 | `backend/app/domains/teacher/` | `frontend/src/app/teacher/`, `frontend/src/features/teacher/` |
| Learning intelligence | **Kabeer** | P11–P15 | `backend/app/domains/learning/`, `backend/seed/` | — (provides APIs) |
| Integration | all three | P16 | — | — |

**Shared files** — change only in a focused PR that a teammate reviews:

| Path | What | Default reviewer |
|---|---|---|
| `backend/app/contracts/`, `contracts/`, `frontend/src/lib/api/` | API contracts + generated types | Kabeer (P11 owner) + consumer |
| `backend/app/db/models/` | Database models | Kabeer + affected owner |
| `backend/app/api/`, `backend/app/core/`, `backend/app/main.py` | App wiring, settings, errors | any teammate |
| `frontend/src/app/layout.tsx`, `globals.css`, `src/components/` | Shared layout/UI | any teammate |
| `.env.example`, `scripts/`, `.github/`, `docs/` | Tooling and docs | any teammate |

Interfaces between areas:

| Producer → Consumer | Contract |
|---|---|
| Kabeer → Aiman | curriculum, `Question`, attempts, `StepCheckResult`, `Hint`, assignments for a student |
| Kabeer → Khizer | `ClassRoster`, `StudentTopicEvidence`, `ClassTopicInsights`, assignments |
| Khizer → Kabeer | `CreateRevisionAssignmentRequest` (teacher assigns revision) |
| Aiman ↔ Kabeer | `LessonContext.focus_misconception_id`/`assignment_id` for revision lessons |
| Everyone | seeded IDs in `backend/seed/` (topic, questions, misconceptions, users, class) |

## Running locally

```bash
npm run setup          # once (and after dependency changes): venv, pip, npm, .env files, seed
npm run dev:backend    # terminal 1 → http://localhost:8000/docs
npm run dev:frontend   # terminal 2 → http://localhost:3000
npm run seed           # reset the local DB to seed data
npm run check          # everything CI runs (use -- --quick to skip the production build)
```

## Branches

`main` always holds the agreed, working foundation. Nobody commits to `main` directly.

```bash
git switch main && git pull
git switch -c feat/p02-ai-conversation      # feat/pNN-short-name, fix/..., chore/..., docs/...
# ...work, commit small and often...
git push -u origin feat/p02-ai-conversation
gh pr create --base main                     # or open the PR on GitHub
```

- One branch per Linear issue (or a tight group, e.g. `feat/p07-p08-recordings`).
- Put the Linear ID in the PR title/body (`FYP-11`) so Linear links it.
- Keep PRs small enough to review in ~15 minutes. Merge your own area daily during the sprint.
- Update your branch from `main` at least once a day: `git fetch && git merge origin/main`.

### M1 prototype: one module branch per teammate

For the M1 working prototype, each teammate **may** instead keep one long-lived branch for their
whole module, with **one commit (or a small series) per Linear issue** and one PR into `main`
that is updated as issues land:

| Module | Owner | Branch | Issues |
|---|---|---|---|
| Teacher virtual TA | Khizer | `feat/teacher-virtual-ta-mvp` | P06–P10 (FYP-10 – FYP-14) |
| Student AI instructor | Aiman | owner's choice, e.g. `feat/student-instructor-mvp` | P01–P05 |
| Learning intelligence | Kabeer | owner's choice, e.g. `feat/learning-intelligence-mvp` | P11–P15 |

Rules for module branches:

- Start from `main`; never commit to `main` directly and never force-push a shared branch.
- Commit each issue separately with its ID in the message, e.g.
  `feat(P08): add transcription and summaries (FYP-12)`, so each issue stays reviewable and
  revertable on its own.
- Keep the module PR description current: which issues are implemented and which are pending.
  Don't describe pending work as working.
- Integrate `main` regularly with `git fetch && git merge origin/main` (merge, don't rebase,
  published commits).
- Stay inside your module's folders (see "Who works where"). Contract, database-model and other
  shared-file changes still go through their own focused PR, as described below.
- Everything in "Before you merge" still applies to the module PR.

## Changing an API contract

Contracts are how three people build in parallel. Do not change request/response shapes inside
a feature PR.

1. **Talk first** — post the proposed change in the team chat and tag the consumer(s).
2. Edit the Pydantic model in `backend/app/contracts/` (prefer **adding** optional fields over
   renaming or removing fields).
3. Run `npm run contracts:sync` — regenerates `contracts/openapi.json` and
   `frontend/src/lib/api/schema.d.ts`.
4. Update or add a fixture in `contracts/fixtures/` and the table in `docs/api-contracts.md`.
5. `npm run check`, then open a **separate** PR labelled as a contract change; the consumer
   approves it.
6. After it merges, everyone merges `main` into their branch.

CI fails if `openapi.json` or `schema.d.ts` is stale, or if a fixture no longer matches its model.
**Never hand-edit or hand-merge the generated files** — on a merge conflict in them, resolve the
Pydantic source and re-run `npm run contracts:sync`.

Database model changes follow the same rule. The prototype has no migrations: after pulling a
model change, run `npm run seed` (this deletes local data).

## Implementing a placeholder endpoint

1. Find your route (its summary starts with your issue, e.g. `[P13]`).
2. Replace `raise not_implemented("P13")` with the real logic. Put logic in a service module
   next to the router (e.g. `domains/learning/practice_service.py`) — keep routers thin.
3. If it needs an AI provider, call `require_llm(settings)` (or `require_speech_to_text`) first.
4. Remove its row from `backend/tests/test_placeholders.py` and add real tests in
   `backend/tests/` (name files after your area, e.g. `test_practice_*.py`).
5. Return exactly the contract model. If the contract doesn't fit, follow the contract process.

## Avoiding merge conflicts

- Stay inside your folders; create new files instead of growing shared ones.
- New backend router? Add one line in `backend/app/api/router.py` — the only shared wiring file.
- New frontend type alias? Add it to `frontend/src/lib/api/types.ts` in its section.
- Don't reformat files you aren't changing. Run `npm run format:backend` only on your own code.
- Dependency added? Commit the lockfile change (`frontend/package-lock.json` or the pinned line
  in `backend/requirements*.txt`) in the same PR and mention it in the description.
- Line endings are normalised by `.gitattributes`; don't change editor settings to override it.

## Before you merge

- [ ] `npm run check` passes locally and CI is green.
- [ ] You tried the flow against the real backend (not only mocks).
- [ ] No secrets, `.env`, `backend/data/` or recordings committed.
- [ ] Contract/DB changes went through their own PR.
- [ ] Linear issue updated by its owner.

## Secrets

Only `.env.example` files are committed. Share real keys privately, never in Git, Linear or PR
comments. Each person can use their own development key.

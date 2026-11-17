## What & why

<!-- One or two sentences. -->

Linear issue(s): FYP-

## Type of change

- [ ] Feature inside my own area (no contract change)
- [ ] **Contract change** (`backend/app/contracts/`, `contracts/`, generated types) — see docs/team-workflow.md
- [ ] Database model change (`backend/app/db/models/`)
- [ ] Shared/infra (layout, API client, config, CI, docs)

## How I tested it

- [ ] `npm run check` passes locally
- [ ] Manually tried the flow in the browser / Swagger UI (describe):

## Contract change checklist (delete if not applicable)

- [ ] Ran `npm run contracts:sync` and committed `contracts/openapi.json` + `frontend/src/lib/api/schema.d.ts`
- [ ] Updated or added fixtures in `contracts/fixtures/`
- [ ] Updated `docs/api-contracts.md`
- [ ] Tagged the teammate(s) whose code consumes this contract

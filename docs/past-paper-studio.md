# Past-paper studio: exam-paper workspace (E01, FYP-28)

Owner: Khizer. Milestone M3 (E01–E07 share the branch `feat/m3-past-paper-studio`).

A student opens a permitted past paper or an original exam-style paper, moves between pages and
questions, zooms, writes answers and saves. Leaving and coming back resumes on the same page with
the same answers. Papers without a recorded permission are never shown to students.

| Part | Code |
|---|---|
| Contracts | `backend/app/contracts/papers.py` (IDs `paper_`, `pq_`, `psn_` in `common.py`) |
| Tables (new only) | `papers`, `paper_questions`, `paper_sessions` (`backend/app/db/models/papers.py`) |
| Service, licensing gate | `backend/app/domains/papers/service.py`, `licensing.py` |
| Endpoints | `backend/app/domains/papers/router.py` (`/api/v1/papers`) |
| Seed | `backend/seed/papers.json`, `backend/seed/papers/*.pdf`, loader `backend/app/domains/papers/seed.py` |
| Sample PDF generator | `backend/app/scripts/make_sample_paper.py` |
| UI | `frontend/src/features/student/papers/`, routes `/student/papers`, `/student/papers/[paperId]` |
| Tests | `backend/tests/test_papers.py`, `frontend/src/features/student/papers/__tests__/` |

New dependency: `pdfjs-dist` (frontend) renders PDF pages on a canvas. It is loaded only when a PDF
paper is opened. After pulling, run `npm run setup` (or `npm ci` in `frontend/`). The new tables
and the sample papers are added on the next backend start; no reseed is needed.

## Papers

| Field | Meaning |
|---|---|
| `format` | `pdf`: the pages are an uploaded PDF. `structured`: original exam-style questions laid out as pages by the UI, from the curriculum questions they link to. |
| `status` | `draft` → `published` → `withdrawn`. Students see `published` only. |
| `source` | `kind` (`original`, `licensed`, `permitted`), `attribution`, `license`, `permission_reference`. Shown on every paper card and in the workspace header. |
| `questions` | The question map: printed `number` (e.g. `2(b)`), `page`, `marks`, optional `question_id` (a curriculum question, so E03/E06 can check and mark it), optional `region` (top/bottom of the page as fractions, outlined when the question is selected). |

### Licensing gate (S08)

A paper can only become `published` if its source passes `licensing.publication_problems`:

- `original`: needs an attribution.
- `licensed` or `permitted`: also needs the `license` it is used under **and** a
  `permission_reference` saying where the permission is recorded.

Uploads are always stored as `draft`. `POST /papers/{id}/publish` refuses with `403 forbidden`
(`details.reason: paper_not_permitted`, `details.problems`) until both are recorded. A draft,
withdrawn or blocked paper gets the same 403 from the detail, file and session endpoints, so it
cannot be opened by URL either. The seed loader refuses to load a `published` seed paper that fails
the gate. Board past papers must not be committed to this repository without a permission record.

## Sessions: navigate, answer, return

One `PaperSession` per student and paper. `POST /papers/{id}/sessions` returns the existing session
(200) or starts one (201), so reopening a paper resumes it.

The workspace saves `current_page`, `zoom` (percent of fit-to-width, 50–300) and the answers that
changed:

- automatically 1.5 s after the last change,
- straight away on **Save page** (also records the page in `saved_pages`),
- when the tab is hidden or closed.

Each save sends the `version` it is based on. If another tab or device saved first, the server
answers `409 conflict` with `details.reason: stale_version`; the workspace stops saving and offers
**Load latest** rather than overwriting newer answers. The version check is a single conditional
`UPDATE`, so two simultaneous saves cannot both win. An empty answer clears it.

### Errors

| Situation | Response | What the student sees |
|---|---|---|
| Paper not published with permission | 403 `forbidden`, `paper_not_permitted` | "This paper isn't available" |
| Unknown paper | 404 | "Not found" |
| `structured` paper's `/file` | 409 `conflict` | n/a (the UI never asks) |
| Stored PDF missing | 409 `conflict`, `file_missing` (logged as an error) | "The PDF could not be opened" with a link to try the file directly |
| PDF fails to render in the browser | n/a | Same notice; the page text is not lost |
| Stale save | 409 `conflict`, `stale_version` | "Saved from another tab" + Load latest |
| Page or question not on the paper, zoom out of range | 422 `validation_error` | n/a (the UI clamps them) |
| Upload: not a PDF, empty, damaged, password-protected, question on a missing page, bad metadata JSON | 422 with `details.errors[].type` (`unsupported_file_type`, `empty_file`, `invalid_signature`, `invalid_pdf`, `password_protected`, `invalid_reference`, `json_invalid`) | n/a (teacher API) |

Log events (`app.papers` logger): `paper.uploaded`, `paper.published`, `paper.session_started`,
`paper.session_saved` (session, version, page, number of changed answers).

## Seeded papers

| ID | What | Shown to students |
|---|---|---|
| `paper_sle_practice_set_a` | Original 3-page PDF (cover + 3 questions), linked to `q_sle_001`–`003` | Yes |
| `paper_sle_exam_style_b` | Original exam-style set (2 pages, structured) | Yes |
| `paper_board_past_paper_pending` | "Board past paper" with no license or permission: the blocked example | No (403) |

The PDF is written by `python -m app.scripts.make_sample_paper` (deterministic; a test checks the
committed file matches the generator). Its questions are the team's own, not a Cambridge paper.

## Demo / test path

Automated: `npm run test:backend -- tests/test_papers.py` and, in `frontend/`,
`npx vitest run src/features/student/papers`.

By hand, with `npm run dev:backend` and `npm run dev:frontend` running:

1. Open <http://localhost:3000/student/papers>. Two papers are listed with an "Original paper"
   badge; the blocked draft is not.
2. Open **Practice Set A (PDF)**. The cover page renders. Use › and the page box to move, and
   −/+/Fit to zoom.
3. Click **Question 2** in the panel: the viewer jumps to page 2 and outlines the question. Type
   an answer and press **Save page**; the button shows "Page saved ✓".
4. Go back to the list: the card says "1 of 3 answered · page 2" and **Continue**. Reopen it: same
   page, zoom and answer.
5. Open the paper in a second tab, change an answer there, then change one in the first tab: the
   first tab shows "Saved from another tab" and **Load latest**.
6. Normal vs. exception case for the gate:
   - <http://localhost:3000/student/papers/paper_board_past_paper_pending> shows "This paper isn't
     available".
   - `curl http://localhost:8000/api/v1/papers/paper_board_past_paper_pending` returns 403
     `paper_not_permitted`.
7. Teacher upload (API; a teacher UI is later work):

   ```bash
   curl -F teacher_id=tch_demo_khan -F file=@backend/seed/papers/sle-practice-set-a.pdf \
     -F 'metadata={"title":"Uploaded set","series":"Licensed test","subject_id":"subj_cambridge_igcse_mathematics","source":{"kind":"licensed","attribution":"Board","license":"School licence"},"questions":[{"number":"1","page":2,"marks":3}]}' \
     http://localhost:8000/api/v1/papers
   curl -X POST -H 'Content-Type: application/json' -d '{"teacher_id":"tch_demo_khan"}' \
     http://localhost:8000/api/v1/papers/<paper_id>/publish     # 403: permission_reference missing
   ```

## Later issues in M3

E02 adds a stylus layer on top of these pages, E03 analyses the working in each answer, E05 adds a
timed exam mode to `PaperSession`, E06 marks linked questions, E07 lets teachers assign papers.

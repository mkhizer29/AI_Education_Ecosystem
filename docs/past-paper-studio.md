# Past-paper studio: exam-paper workspace (E01, FYP-28) and annotation layer (E02, FYP-29)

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
| Tests | `backend/tests/test_papers.py`, `test_paper_ink.py`, `frontend/src/features/student/papers/__tests__/` |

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

## Annotation layer (E02, FYP-29)

Students write and draw on the paper itself. The tools sit in a second toolbar row above the page:

| Tool | What it makes |
|---|---|
| Select / scroll | Nothing: clicks go through to the page (default) |
| Pen | Freehand handwriting or drawing (4 colours) |
| Highlighter | Wide translucent stroke, always drawn under ink |
| Underline | A straight, level line (drag from start to end) |
| Text note | Typed text at the clicked point (Enter to place, Esc to cancel) |
| Eraser | Removes any mark it touches; one drag is one undo step |

Also **Undo / Redo** (per page, 100 steps), **Clear page** (undoable), and layer checkboxes (Ink,
Highlights, Notes) that hide a layer without deleting it.

**Alignment.** Marks are stored in page units: the page is 1000 wide and y uses the same units, so
an A4 page is about 1414 tall. The overlay is an SVG with that viewBox laid exactly over the page,
so marks stay on the same words at every zoom, after scrolling and after reload.

**Saving.** Each page's marks are saved 1 s after the last change (and when the tab is hidden) with
`PUT /papers/sessions/{id}/ink/{page}`, which replaces the page and carries its `version`. Another
tab saving the same page first gives `409 stale_version`; the toolbar then shows
"Page N marks changed in another tab · Load latest" and stops saving that page.

**Snapshots for interpretation.** **Send my working** saves the page, then
`POST /papers/sessions/{id}/snapshots` freezes a copy of its marks plus a PNG of the page with the
marks drawn on it (1000 px wide; PDF pages include the printed paper). The snapshot is linked to the
selected question, or the only question on the page, or the question whose region holds most of
the marks. Snapshots never change afterwards; E03 reads them (`status` will gain `analysed`).

Limits: 2000 marks per page, 4000 points per mark, 500 characters per note, 3 MB PNG.

| Situation | Response |
|---|---|
| Mark malformed (text mark without text, underline without exactly 2 points, bad colour, point off the page) | 422 |
| Two marks with the same `mark_id`, or a page past the end | 422 |
| Another student's session or snapshot | 404 |
| Paper withdrawn after the session started | 403 `paper_not_permitted` |
| Snapshot of a page with no saved marks | 409 `no_marks` |
| Snapshot image not base64 or not a PNG, or too large | 422 |

Log events: `paper.ink_saved`, `paper.ink_snapshot_submitted`. Tables (new only):
`paper_ink_pages`, `paper_ink_snapshots`. Code: `backend/app/domains/papers/ink_service.py`,
`frontend/src/features/student/papers/ink-model.ts` (pure model: undo/redo, eraser, layers),
`ink-layer.tsx` (overlay and PNG), `ink-toolbar.tsx`, `use-paper-ink.ts`. Tests:
`backend/tests/test_paper_ink.py`, `frontend/src/features/student/papers/__tests__/ink-model.test.ts`
and the annotation cases in `paper-workspace.test.tsx`.

### E02 demo

1. Open **Practice Set A (PDF)**, go to page 2. Pick **Highlighter** and drag over `2x + y = 7`;
   pick **Pen** and write under question 1; pick **Text note**, click beside question 2, type
   "check sign", press Enter. The toolbar shows "Marks saved".
2. Change the zoom (−, +, Fit) and scroll: every mark stays on the same spot of the paper.
3. Reload the page: the marks come back. Untick **Highlights**: the highlight hides, nothing is
   deleted.
4. **Undo** twice and **Redo** once; **Clear page**, then **Undo** brings everything back.
5. Press **Send my working**: "Sent page 2 (question 1) for checking." The snapshot is listed by
   `GET /api/v1/papers/sessions/<session_id>/snapshots?student_id=stu_demo_ali` and its PNG opens
   at `/api/v1/papers/snapshots/<snapshot_id>/image?student_id=stu_demo_ali`.
6. Exception case: on page 3 (no marks) the button is disabled; through the API the same request
   returns `409 no_marks`.

## Later issues in M3

E03 analyses the working in each answer, E05 adds a
timed exam mode to `PaperSession`, E06 marks linked questions, E07 lets teachers assign papers.

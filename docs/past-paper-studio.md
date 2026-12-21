# Past-paper studio: workspace (E01, FYP-28), annotation layer (E02, FYP-29), step-aware analysis (E03, FYP-30), progressive hints (E04, FYP-31), guided and timed exam modes (E05, FYP-32), marking and worked review (E06, FYP-33), teacher assignments and remediation (E07, FYP-34)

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

## Step-aware analysis (E03, FYP-30)

A student asks for one question's working to be checked. Each line of working is a step,
checked by the practice step checker (P13, symbolic, linear systems in `plain` format) against
the linked curriculum question's reference solution. The known-mistake matcher (A05) names a
misconception when a wrong step is a familiar slip. The result gives each step a verdict and a
location, the first step where the working diverges, and whether the answer was reached.

`POST /api/v1/papers/sessions/{session_id}/analyses` with `RequestPaperAnalysis`:

| `source` | Reads | Notes |
| --- | --- | --- |
| `typed` | the saved answer box for `paper_question_id`, one step per line | location = line, plus the question's page and region |
| `handwriting` | an ink snapshot (`snapshot_id`, E02) | typed notes on the page are read as written; pen strokes go to the handwriting reader; only marks inside the question's region (on its page) count |

Statuses: `analysed`, `needs_confirmation`, `recognition_unavailable`, `empty`.

**Confidence gates (never invent an error).**

* A recognised handwritten line below `RECOGNITION_CONFIDENCE_GATE` (0.85), or one that can't be
  read as a step, puts the whole analysis in `needs_confirmation`: nothing is marked, and
  `recognized_lines` shows what was read, flagged per line. The student corrects the lines in
  the panel and asks again with `confirmed_lines`. The reader isn't called again; confirmed
  lines are checked like typed ones and keep their place on the page.
* A step the checker can't decide (non-linear, prose such as "add the equations") is
  `uncertain` or `unsupported`, never `incorrect`.
* Pen working with no reader configured (or no page image) answers `recognition_unavailable`
  with advice to type the steps, rather than a guess.

**Handwriting reader.** `backend/app/domains/papers/recognition.py`. One adapter: a Groq
vision model set by `VISION_MODEL` (uses `LLM_API_KEY`, `LLM_PROVIDER=groq`). Blank = off. It
returns lines with a self-reported confidence and a vertical band, which are clamped and
validated; malformed output counts as unreadable. Reader failures are `503 service_unavailable`
with `details.reason` (`rate_limited`, `auth`, ...). The model's confidence is not calibrated,
so the gate is deliberately strict and the confirmation step is the real safeguard. Tests
override `get_handwriting_recognizer` with a fake, so CI never calls a remote API.

Analyses are stored in `paper_analyses` and listed by
`GET /api/v1/papers/sessions/{session_id}/analyses?student_id=&paper_question_id=`. A snapshot
that was analysed shows `status: analysed`. Log event: `paper.analysis`.

Code: `backend/app/domains/papers/analysis_service.py`, `recognition.py`;
`frontend/src/features/student/papers/use-paper-analysis.ts`, `analysis-panel.tsx` (the
"Check my working" card under each answer, step list and the confirm-lines form). Tests:
`backend/tests/test_paper_analysis.py` (21), the "Step-aware checking" cases in
`paper-workspace.test.tsx`.

### E03 demo

1. Open **Exam-style Set B**. In question 1 type `2x = 20` and `x = 10` on two lines, then
   **Check my working**: "Line 1 is where your working first goes wrong. It looks like:
   Different operation on each side." with both lines marked.
2. Replace it with `2x = 4`, `x = 2`, `2 + 2y = 8`, `y = 3`: every line is correct and the
   answer is reached. With `add them` on the first line, that line is "Not checked", not wrong.
3. Handwriting without a reader: on **Practice Set A (PDF)** page 2, write with the **Pen** in
   question 1 and press **Send my working**: the card says reading handwriting isn't set up.
   Add **Text notes** `3x = 9` and `x = 3` in question 1 instead (erase the pen strokes), send
   again: the notes are checked with their place on the page.
4. With `VISION_MODEL` set, pen working is read; any unsure line shows "check this" and nothing
   is marked until you confirm or correct it and press **Check these lines**.

## Progressive contextual hints (E04, FYP-31)

Hints follow a check (E03), so each one is tied to an analysis and, when it repairs a mistake,
to the wrong step (`analysis_id`, `step_index`). The ladder is gentle, then conceptual, then
guided:

| Level | Style | Wrong step (repair) | On track but unfinished |
| --- | --- | --- | --- |
| 1 | gentle | "Line N: Have another look at this step." plus the concept behind it | the idea for the next step |
| 2 | conceptual | the A05 known mistake as a question ("A common slip at this point: ...") | a guided question |
| 3 | guided | the next step to write | "Next step: ..." |

* **Checkpoints.** When a check finds a wrong step, the analysis comes back with a level-1
  hint (`PaperAnalysis.hint`, `trigger: checkpoint`). Working that is on track gets no hint,
  so correct progress is never interrupted.
* **Asking.** `POST /papers/sessions/{id}/hints` `{analysis_id}` gives the next level;
  `{alternative: true}` explains the latest level another way. After level 3 the answer is
  `409 max_level`. A hint on an unchecked or unreadable result is `409 not_analysed`.
* **Mute and snooze.** `PUT /papers/sessions/{id}/hint-preferences` with `muted` or
  `snooze_minutes` (0–120, 0 ends a snooze) stops checkpoint hints; asking still works.
  `GET` returns the current state.
* **No early solution.** Text comes from the rule-based P14 generator. Its guard replaces any
  text that states the value of an unknown the student hasn't found, and level 3 is only the
  next step. No AI provider is needed.
* A06 policy: hints are offered only at a detected wrong step, and the student controls the
  pace. E05's timed exam mode will turn hints off.

Tables: `paper_hints`, `paper_hint_prefs`. Log events: `paper.hint`, `paper.hint_preferences`.
Code: `backend/app/domains/papers/hint_service.py`; frontend `HintBox` and `HintSettings` in
`analysis-panel.tsx`, state in `use-paper-analysis.ts`. Tests: `backend/tests/test_paper_hints.py`
(10) and the "Progressive hints" cases in `paper-workspace.test.tsx`.

### E04 demo

1. On **Exam-style Set B** question 1, type `2x = 20` and `x = 10`, then **Check my working**.
   Under the result: "Hint 1 · Gentle nudge: Line 1: Have another look at this step. ...".
2. **Another hint**: "Hint 2 · The idea: A common slip at this point: Subtracted the left-hand
   sides but added the right-hand sides (12 + 8). ..."; again: "Hint 3 · Next step: Subtract the
   second equation from the first to eliminate y." The button then goes away.
3. **Explain it differently** adds "Another way" at the same level.
4. Correct working (`2x = 4`, `x = 2`) checks with no hint offered.
5. Untick **Offer hints when I go wrong** (or **Snooze 15 min**) and check wrong working again:
   no hint appears until you press **Get a hint**.

## Guided practice and timed exam modes (E05, FYP-32)

A paper session now has a `mode`. Each mode keeps its own unfinished attempt, so practising
and sitting the paper as an exam never mix.

| | `guided` (Practise) | `exam` (Timed exam) |
| --- | --- | --- |
| Clock | none | `deadline_at` = start + the paper's `duration_minutes`; `time_remaining_seconds` from the server |
| Check my working (E03) | if `settings.instant_feedback` | only after submitting (review) |
| Hints (E04) | if `settings.hints_allowed` | never, not even in review |
| Send my working | if feedback is on | hidden until submitted |
| Autosave, resume, ink | yes | yes; reopening resumes the same clock |

* `POST /papers/{paper_id}/sessions` `{student_id, mode, settings?, new_attempt?}` reopens the
  latest attempt in that mode (200: an unfinished one resumes, a submitted one opens for review)
  or starts one (201, `attempt` 1, 2, ...). `new_attempt: true` (the **Start a new attempt**
  button) starts the next attempt once the latest is submitted. An exam needs a
  time limit (`409 no_time_limit` otherwise).
* `POST /papers/sessions/{id}/submit` hands the attempt in (`submit_reason: student`; at or after
  the deadline it is recorded as `time_up`). Submitting twice changes nothing.
* An exam past its deadline (plus a 30 s grace for the last autosave) is submitted by the server
  the next time it is read, with the answers saved by then. Later saves, ink edits and setting
  changes are `409 submitted` (`details.submit_reason`).
* Checks and snapshots that the mode doesn't allow are `409 feedback_after_submit`; hints are
  `409 hints_off`; changing an exam's settings is `409 exam_mode`.
* `PUT /papers/sessions/{id}/settings` (guided): `{hints_allowed, instant_feedback}`.
* Timestamps: `started_at`, `deadline_at`, `submitted_at`, and each answer's `updated_at`.
* The paper list's `progress` shows the attempt in progress (else the latest), with its mode
  and status; the card has **Practise/Continue** and **Timed exam/Resume exam**.

**Database note.** E05 changed `paper_sessions`, which exists only on this branch. A local
database made before E05 needs `python -m app.scripts.reset_paper_tables` once (it recreates
only the `paper*` tables and reseeds the papers).

Code: `service.py` (`start_session`, `_expire`, `submit_session`, `update_settings`), gates in
`analysis_service.py`, `hint_service.py`, `ink_service.py`; frontend `mode-bar.tsx` (clock,
submit, guided settings, review banner) and `use-paper-session.ts`. Tests:
`backend/tests/test_paper_modes.py` (10) and the "Guided and timed exam modes" cases in
`paper-workspace.test.tsx`.

### E05 demo

1. **Past papers** → Exam-style Set B → **Timed exam**. The bar shows "Timed exam · attempt 1"
   and a 20:00 countdown; there is no Check my working, Send my working or hint control.
2. Type an answer, reload the page: the answer is there and the clock carries on (it didn't
   restart).
3. **Submit exam** → **Yes, submit**: "Submitted at HH:MM". Answers and marks are read-only, and
   **Check my working** is open for review (no hints). **Start a new exam attempt** begins
   attempt 2.
4. Exception case: let the clock run out (or set `deadline_at` in the past). The page hands the
   exam in by itself ("Time up at ..."); a save from another tab gets `409 submitted`.
5. **Practise**: "Guided practice" with **Hints** and **Check as I go** toggles. Turning off
   Check as I go hides checking until you hand in.

## Marking and worked review (E06, FYP-33)

A submitted attempt can be marked: `POST /papers/sessions/{id}/marking` `{student_id}` (201,
`409 not_submitted` before submitting); `GET .../marking?student_id=` returns the latest one.
Each marking is stored (`paper_markings`); marking again adds a new one.

**How a question is scored.** The working (the typed answer, or else the latest confirmed
handwriting check from E03) is checked line by line with the symbolic step checker (P13), then
scored with a mark scheme built for the question type (simultaneous linear equations). The
categories follow mark-scheme conventions, but the wording is our own:

| Mark | Earned by |
| --- | --- |
| M1 combine (4+ mark questions) | a correct new equation in both unknowns, e.g. after scaling; implied by a correct elimination |
| M1 eliminate | a correct equation in one unknown that isn't yet the answer (`3x = 9`) |
| M1 substitute (5+ marks) | a correct equation in the other unknown; implied by both values |
| A1 per unknown | the correct value stated, **dependent on an M mark** (a bare answer earns nothing) |

Restating a given equation earns nothing. Each mark records the line that earned it, or a note
saying why it wasn't given. Each line shows its verdict and the codes it earned. Scoring is a
pure function, so the same working always gets the same score.

**Flagged, not guessed.** A question gets `needs_review` when a line couldn't be checked (prose,
a step the checker doesn't support) or the handwriting reading wasn't confirmed. It shows only a
`provisional` score with the reason, and it isn't counted in `total_awarded`/`total_marked`.
`blank` scores 0; `unsupported` (not linked to a curriculum question) is left to a teacher.

**Worked review.** Each question carries its worked solution, taken from the linked curriculum
question's reference steps. Those are original content, so no board's mark scheme is reproduced
(S08).

Code: `marking_service.py` (`mark_question`, `mark_session`). Frontend: `marking-panel.tsx`
(score summary and per-question card) and `use-paper-marking.ts`. Tests:
`backend/tests/test_paper_marking.py` (13 tests, including 8 sample-working cases with their
expected scores) and the "Marking and worked review" frontend case.

### E06 demo

1. Exam-style Set B → **Timed exam** (or Practise). Q1: `2x = 4`, `x = 2`, `2 + 2y = 8`,
   `y = 3`. Q2: `multiply the second by 3`, `11x = 22`, `x = 2`. Leave Q3 blank.
2. **Submit exam** → **Yes, submit** → **Mark my attempt**. The result is "Score: 3 / 6 (of 10 on
   the paper)" and "1 question needs a teacher to confirm its mark".
3. Q1 is 3 / 3 Marked: M1 on line 1, A1 on lines 2 and 4, each line ticked.
   **Show worked solution** lists the reference steps.
4. Exception case: Q2 is "3 / 4 (provisional)" and needs a teacher, because line 1 couldn't be
   checked. Q3 is 0 / 3 "Not answered". A bare `x = 3, y = 1` scores 0 with "no method is shown".
5. Reload: the submitted attempt reopens with its marking; **Start a new exam attempt** begins
   the next one.

## Teacher-linked assignments and remediation (E07, FYP-34)

A teacher assigns a **published** paper (its rights cleared, S08) to students in their own class
(C01–C04 rules: the class must be theirs, the students enrolled). An assignment can be the
whole paper or a segment of its questions, set as guided practice (with the teacher's hint and
checking settings) or as a timed exam (the whole paper only). One `paper_assignments` row is
created per student.

| Endpoint | |
| --- | --- |
| `POST /paper-assignments` | `CreatePaperAssignmentRequest` → one `PaperAssignment` per student (201) |
| `GET /paper-assignments?teacher_id=&student_id=&class_id=` | at least one filter |
| `GET /paper-assignments/{id}?teacher_id=` or `?student_id=` | its teacher or its student only (else 404) |
| `GET /paper-assignments/{id}/review?teacher_id=` | `PaperAssignmentReview` |
| `POST /paper-assignments/{id}/remediation` | sets revision practice: a P15 `RevisionAssignment` (201) |

(A separate prefix, so it doesn't collide with `/papers/{paper_id}`.)

* **Student side.** The past-papers page has a **From your teacher** section. **Start** opens
  `/student/papers/{paper}?assignment={id}`, which sends `assignment_id` when the session
  starts. The attempt is then linked to the assignment: it uses the assignment's mode and
  settings, and reopening returns the same attempt. If an unlinked practice attempt is already
  open in that mode, it becomes the assigned one, and if that attempt belongs to another
  assignment the student gets `409 other_attempt_open`. The session carries `assignment_id` and
  `assigned_question_ids`, and the workspace shows only those questions. The teacher's settings
  can't be changed (`409 assigned`), and a handed-in assignment doesn't offer a new attempt.
  The assignment's `status` follows the attempt: `assigned`, then `in_progress`, then
  `submitted`.
* **Marking** (E06) of a linked attempt covers only the segment.
* **Teacher review** (Teacher workspace, **Past-Paper Assignments**). For each assigned
  question it shows:
  * the student's answer;
  * the latest step check, with each line's verdict and any matched misconception;
  * the hints the student was shown;
  * the marks (a submitted attempt is marked automatically when the review opens).

  It also lists the **weaknesses** (matched misconceptions, most frequent first, with the
  questions they came from), the questions where marks were lost, and suggested practice
  questions from the paper's topic, with those that exercise the top weakness first.
* **Targeted revision.** **Set revision practice** creates a P15 revision assignment of those
  original practice questions, focused on the top weakness. The student sees it in **From your
  teacher** as a revision card that links to the AI-guided practice (P05) with that
  assignment. Before the paper is submitted the request is `409 not_submitted`; a paper with no
  topic gives `409 no_topic`.

Code: `assignment_service.py` and `assignment_router.py`, `service.start_session` (the
`assignment_id` path), and the segment filter in `marking_service.mark_session`. Frontend:
`features/teacher/paper-assignments/`, the library's **From your teacher** section, and
`assignmentId` in `use-paper-session.ts`. Tests: `backend/tests/test_paper_assignments.py` (4)
and the "Teacher-assigned papers" frontend cases.

### E07 demo

1. Teacher workspace → **Past-Paper Assignments**. Choose Exam-style Set B, guided practice,
   tick Q1 and Q3, tick Ali only, add a note, and click **Assign paper**. Ali's row shows
   "Assigned · Q1, Q3 · guided".
2. Student workspace → **Past papers**. **From your teacher** shows the card with the note.
   **Start** opens only Questions 1 and 3, with "Set by your teacher · hints on · checking on".
3. Q1: `2x = 20`, `x = 10` → **Check my working** (a hint appears). Q3: `3x = 9`, `x = 3`,
   `3 - y = 2`, `y = 1`. **Hand in** → "Handed in to your teacher".
4. Teacher: Ali is **Submitted** → **View work**. Q1 shows 0 / 3, with ✗ lines tagged "Different
   operation on each side" and 1 hint shown. Q3 shows 3 / 3. The weakness is "Different operation
   on each side · Q1", and the list shows "Score 3 / 6".
5. **Set revision practice (3 questions)** → "Revision practice set". Back in the student
   workspace, **From your teacher** has a **Revision practice** card whose questions open the
   guided practice for that assignment.
6. Exception cases: assigning to another teacher's class (403), to a student outside the class
   (400), or a draft paper (403), or setting revision before hand-in (409), are all refused.
   Another student opening the assignment gets 404.

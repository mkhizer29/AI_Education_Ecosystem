# Teaching content library (T01, FYP-44) and library Q&A (T02, FYP-45)

Owner: Khizer. One place for a teacher's recordings and documents: upload, organise, search, open,
and ask questions with sources.

| Part | Code |
|---|---|
| Contracts | `backend/app/contracts/library.py`, fixtures in `contracts/fixtures/library/` |
| Tables (new only) | `library_documents`, `library_passages` (`backend/app/db/models/library.py`) |
| Upload, processing, edit, file access | `backend/app/domains/teacher/library_service.py` |
| Text extraction | `backend/app/domains/teacher/document_text.py` |
| Automatic category, topic, key terms | `backend/app/domains/teacher/library_labels.py` |
| List and search | `backend/app/domains/teacher/library_search.py` |
| Questions: retrieval, answers | `backend/app/domains/teacher/library_retrieval.py`, `library_qa.py` |
| UI | `frontend/src/features/teacher/library/`, routes `/teacher/library`, `/teacher/library/new` |
| Question UI | `frontend/src/features/teacher/assistant/` (`library-chat.tsx`, `chat-frame.tsx`), route `/teacher/assistant` |
| Tests | `backend/tests/test_library.py`, `test_library_qa.py`, `frontend/tests/library-state.test.mjs`, `library-answer-state.test.mjs` |

Only questions call the AI provider (Groq free tier, one or two short calls per question). Upload,
processing and search need no API key. The only new dependency is `pypdf`.
After pulling, run `npm run setup` (or `pip install -r requirements-dev.txt` in the venv). The new
tables are created on the next backend start; no reseed is needed.

## What it supports

| Type | Formats | Text located by |
|---|---|---|
| Audio / video | MP3, WAV, M4A, MP4, WebM (P07 upload, P08 transcription, unchanged) | time |
| PDF | `.pdf` | page |
| Slides | `.pptx` (speaker notes included) | slide |
| Notes / worksheets | `.docx`, `.md`, `.txt` | section (these files have no fixed pages) |

Document limit: `MAX_DOCUMENT_MB` (25 by default). Recordings keep `MAX_UPLOAD_MB`.

## Processing

`processing → ready`, or `failed` with a code the teacher can act on. The file is always kept and
can be opened; a failed document can be retried.

| Code | Meaning |
|---|---|
| `no_text_found` | No selectable text, usually a scan. OCR is not included. |
| `password_protected` | The PDF needs a password. |
| `unreadable_file` | Damaged or not the expected format. |
| `file_too_complex` / `document_too_long` | Over the safety limits (see `document_text.py`). |
| `file_missing` | The stored file is gone. Upload it again. |
| `processing_interrupted` | The server restarted while reading. |
| `extraction_failed` | Unexpected error (logged on the server). |

Extraction is an in-process background job (one backend process), like P08. It opens no database
transaction while reading the file.

## Automatic labels

- **Category:** title and filename words, then the format (slides for `.pptx` and landscape PDFs).
- **Topic:** set only when the text clearly matches one curriculum topic; ties are left empty.
- **Key terms:** most frequent phrases. For recordings, the topics in the stored P08 summary.

They are marked `auto` (`category_source`, `topic_source`) and shown with an "Auto" tag. A
teacher's choice is never replaced, including a topic they cleared.

## Search

`GET /teacher/library/items?teacher_id=…&q=…` looks in titles, file names, topics, key terms,
document text, original transcripts and stored English / Roman Urdu views. Every term must appear
in the item; terms match the start of a word. Each item has up to three `matches` with a page,
slide, section or time. Snippets always quote the original text.

Passage IDs are stable unless a document is read again, so answers can cite them.

## Questions (T02)

`POST /teacher/library/questions` answers from all processed recordings and readable documents, or
from one class, one topic or up to 20 chosen items. It is stateless and writes nothing.

1. **Find.** Word-based ranking over transcript windows (plus stored English / Roman Urdu views) and
   document passages: rare words and matching more of the question count more, titles help, and one
   item can't use up the context (about 5.5 KB, to fit the free tier). If nothing matches, one small
   AI call suggests search words (other languages, synonyms). Still nothing: "not found", without
   asking the model to guess. Broad questions use a sample of the newest items (`coverage.partial`).
2. **Answer.** The model sees only those lines and must cite them.
3. **Check (in code).** Unknown citations are dropped. Times, pages and IDs come from the database.
   A quote is kept only if it is word for word in the original text. An answer without a valid
   citation, or that claims something was *not* taught, becomes "not found".

Disclosures: `support` (`explicit`, `inferred`, `none`), `sources[].uncertain` (unclear audio; an
answer resting only on it is never `explicit`) and `coverage` (what was searched, and how many items
could not be).

Errors: 404 an item that is missing or another teacher's; 409 `nothing_to_search`; 422 invalid; 503
AI not configured, rate-limited (`retry_after_seconds`), unavailable or invalid output (nothing is
cached). The same question on unchanged material is answered from memory.

Transcripts, documents, titles and questions are untrusted: they are flattened so they can't open or
close a prompt section or imitate a citation, and the prompt says to ignore instructions in them.

A02 (versioned curriculum retrieval) does not exist yet; `library_retrieval.find()` is the one place
to replace.

## Permissions

Every endpoint needs the owning `teacher_id`; another teacher gets the same `404` as a missing
item. As everywhere in the prototype this is a demo identifier, not a login (S01).

## Manual test

1. `npm run dev:backend`, `npm run dev:frontend`, open <http://localhost:3000/teacher/library>.
2. **Add document** → a text PDF named like "worksheet" about simultaneous linear equations, with
   category and topic on *Detect automatically*. Expect **Ready**, category *Worksheet* and the
   topic, both marked *Auto*.
3. Add a `.pptx` and a `.docx`. Search a word from each: the match names the slide or section.
4. Select a page match: the passage is highlighted, and **Open** shows the PDF at that page.
5. Search a word said in a processed recording: the match opens that transcript line.
6. **Edit details**, change the category: the *Auto* tag goes away and the list updates.
7. Open **Virtual TA** → **Everything** (needs the Groq key). Ask about something in a document and in
   a processed lesson: each source opens the exact page or transcript line.
8. Ask something that isn't in your material: it says so and shows what was searched. Choose a class
   or topic, or **Ask about this** on a document: only that material is used.
9. Negative cases: a `.doc` file (asks for `.docx`), a scanned PDF (fails, can still be opened), a
   renamed `.exe` (rejected), a search with no results.

Automated: `npm run check`.

## Limits

- No OCR, no `.doc`/`.ppt`, no images. No delete yet. Recordings can't be re-categorised here.
- Search and question retrieval are word-based, not semantic, and scan stored text (fine at
  prototype size). A question worded very differently from the material may be "not found".
- Each question is answered on its own; earlier messages are not used. About one or two questions a
  minute fit the free tier, shared with the student instructor.
- Files are on local disk until S02 provides storage.

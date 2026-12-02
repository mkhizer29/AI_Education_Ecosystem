# Teaching content library (T01, FYP-44)

Owner: Khizer. One place for a teacher's recordings and documents: upload, organise, search, open.

| Part | Code |
|---|---|
| Contracts | `backend/app/contracts/library.py`, fixtures in `contracts/fixtures/library/` |
| Tables (new only) | `library_documents`, `library_passages` (`backend/app/db/models/library.py`) |
| Upload, processing, edit, file access | `backend/app/domains/teacher/library_service.py` |
| Text extraction | `backend/app/domains/teacher/document_text.py` |
| Automatic category, topic, key terms | `backend/app/domains/teacher/library_labels.py` |
| List and search | `backend/app/domains/teacher/library_search.py` |
| UI | `frontend/src/features/teacher/library/`, routes `/teacher/library`, `/teacher/library/new` |
| Tests | `backend/tests/test_library.py`, `frontend/tests/library-state.test.mjs` |

No AI provider is called and no API key is needed. The only new dependency is `pypdf`.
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

Passage IDs are stable unless a document is read again, so T02 can cite them.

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
7. Negative cases: a `.doc` file (asks for `.docx`), a scanned PDF (fails, can still be opened), a
   renamed `.exe` (rejected), a search with no results.

Automated: `npm run check`.

## Limits

- No OCR, no `.doc`/`.ppt`, no images. No delete yet. Recordings can't be re-categorised here.
- Search is word-based, not semantic, and scans stored text (fine at prototype size).
- Files are on local disk until S02 provides storage.

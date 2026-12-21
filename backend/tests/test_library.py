"""T01 — teaching content library: upload, extraction, labels, search, files, permissions.

Every test uses a temporary database and upload directory; no AI provider is configured or called.
"""

import sqlite3
import threading
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.db.base import utcnow
from app.db.models import (
    ClassRow,
    LibraryDocumentRow,
    RecordingRow,
    TranscriptSegmentRow,
    TranscriptViewSegmentRow,
    UserRow,
)
from app.domains.teacher import document_text, library_labels, library_service
from app.main import create_app
from tests.conftest import make_settings
from tests.library_files import (
    docx_paragraph,
    encrypted_pdf,
    make_docx,
    make_pdf,
    make_pptx,
    make_zip,
)

URL = "/api/v1/teacher/library"
TEACHER = "tch_demo_khan"
OTHER = "tch_other"
CLASS = "cls_demo_grade10"
TOPIC = "topic_simultaneous_linear_equations"
PDF, TXT, MD = "application/pdf", "text/plain", "text/markdown"
PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

LESSON_PDF = make_pdf(
    [
        "Solving simultaneous linear equations by elimination",
        "Multiply one equation so the coefficients match",
    ]
)


def upload(client: TestClient, name="notes.pdf", content=LESSON_PDF, ctype=PDF, **fields):
    data = {"teacher_id": TEACHER, "title": "Elimination lesson", **fields}
    return client.post(
        f"{URL}/documents",
        data={k: v for k, v in data.items() if v is not None},
        files={"file": (name, content, ctype)},
    )


def uploaded(client: TestClient, *args, **kwargs) -> dict:
    """Upload, then read the result (TestClient runs the background job before returning)."""
    response = upload(client, *args, **kwargs)
    assert response.status_code == 201, response.text
    return get(client, response.json()["document_id"])


def get(client: TestClient, document_id: str, teacher_id=TEACHER) -> dict:
    response = client.get(f"{URL}/documents/{document_id}", params={"teacher_id": teacher_id})
    assert response.status_code == 200, response.text
    return response.json()


def passages(client: TestClient, document_id: str) -> list[dict]:
    response = client.get(f"{URL}/documents/{document_id}/passages", params={"teacher_id": TEACHER})
    assert response.status_code == 200, response.text
    return response.json()["passages"]


def items(client: TestClient, teacher_id=TEACHER, **params) -> dict:
    response = client.get(f"{URL}/items", params={"teacher_id": teacher_id, **params})
    assert response.status_code == 200, response.text
    return response.json()


def titles(result: dict) -> list[str]:
    return [i["title"] for i in result["items"]]


def stored_files(settings: Settings) -> list[Path]:
    root = settings.resolved_file_storage_dir
    return [p for p in root.rglob("*") if p.is_file()] if root.exists() else []


def assert_error(response, status: int, field: str, error_type: str) -> None:
    assert response.status_code == status, response.text
    [detail] = response.json()["error"]["details"]["errors"]
    assert detail["loc"] == ["body", field]
    assert detail["type"] == error_type


def add_rows(client: TestClient, *rows) -> None:
    with client.app.state.session_factory() as db:
        for row in rows:  # parents first: foreign keys are enforced
            db.add(row)
            db.flush()
        db.commit()


def add_other_teacher(client: TestClient) -> None:
    add_rows(
        client,
        UserRow(id=OTHER, role="teacher", display_name="Other Teacher"),
        ClassRow(id="cls_other", teacher_id=OTHER, name="Other class"),
    )


def add_recording(client: TestClient, recording_id="rec_lib1", **values) -> None:
    row = {
        "id": recording_id,
        "teacher_id": TEACHER,
        "class_id": CLASS,
        "topic_id": None,
        "title": "Week 6 recording",
        "original_filename": "week6.mp3",
        "content_type": "audio/mpeg",
        "size_bytes": 3,
        "storage_path": f"recordings/{recording_id}.mp3",
        "status": "ready",
        **values,
    }
    add_rows(client, RecordingRow(**row))


def add_segment(client: TestClient, text: str, index=1, recording_id="rec_lib1") -> str:
    segment_id = f"seg_{recording_id}_{index:04d}"
    add_rows(
        client,
        TranscriptSegmentRow(
            id=segment_id,
            recording_id=recording_id,
            index=index,
            start_ms=index * 1000,
            end_ms=index * 1000 + 900,
            text=text,
        ),
    )
    return segment_id


# --- Upload and extraction -------------------------------------------------------------------


def test_upload_answers_processing_then_becomes_ready(client: TestClient) -> None:
    response = upload(client, class_id=CLASS)
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["status"] == "processing"
    assert body["document_id"].startswith("doc_")
    assert body["unit_count"] is None
    assert "storage_path" not in body
    done = get(client, body["document_id"])
    assert done["status"] == "ready"
    assert done["error"] is None
    assert done["class_id"] == CLASS
    assert (done["format"], done["locator_type"], done["unit_count"]) == ("pdf", "page", 2)


def test_pdf_passages_keep_page_numbers_and_skip_blank_pages(client: TestClient) -> None:
    doc = uploaded(client, content=make_pdf(["First page text here", "", "Third page text here"]))
    assert doc["unit_count"] == 3
    got = passages(client, doc["document_id"])
    assert [(p["number"], p["text"]) for p in got] == [
        (1, "First page text here"),
        (3, "Third page text here"),
    ]
    assert {p["locator_type"] for p in got} == {"page"}


def test_pptx_uses_presentation_order_and_includes_notes(client: TestClient) -> None:
    content = make_pptx(
        [["Elimination", "Match the coefficients"], ["Worked example", "x = 3"]],
        notes={2: "Ask the class to check both equations"},
    )
    doc = uploaded(client, "deck.pptx", content, PPTX)
    assert (doc["locator_type"], doc["unit_count"], doc["category"]) == ("slide", 2, "slides")
    got = passages(client, doc["document_id"])
    assert [(p["number"], p["heading"]) for p in got] == [(1, "Elimination"), (2, "Worked example")]
    assert got[1]["text"].endswith("Notes: Ask the class to check both equations")
    assert "99" not in got[1]["text"]  # the slide-number field is not content


def test_docx_sections_tables_maths_and_no_duplicated_text(client: TestClient) -> None:
    body = (
        docx_paragraph("Before any heading")
        + docx_paragraph("Method", "Heading1")
        + "<w:p><w:r><w:t>Solve </w:t></w:r><m:oMath><m:r><m:t>2x+y=7</m:t></m:r></m:oMath></w:p>"
        + f"<w:tbl><w:tr><w:tc>{docx_paragraph('Cell text')}</w:tc></w:tr></w:tbl>"
        + docx_paragraph("Practice", "Heading2")
        + '<w:p xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><w:r>'
        + "<mc:AlternateContent><mc:Choice><w:t>Shown once</w:t></mc:Choice>"
        + "<mc:Fallback><w:t>Shown once</w:t></mc:Fallback></mc:AlternateContent></w:r></w:p>"
        + "<w:p><w:del><w:r><w:delText>Deleted text</w:delText></w:r></w:del></w:p>"
    )
    doc = uploaded(client, "sheet.docx", make_docx(body), DOCX)
    got = passages(client, doc["document_id"])
    assert [(p["number"], p["heading"]) for p in got] == [(1, None), (2, "Method"), (3, "Practice")]
    assert "2x+y=7" in got[1]["text"] and "Cell text" in got[1]["text"]
    assert got[2]["text"].count("Shown once") == 1
    assert "Deleted" not in got[2]["text"]
    assert doc["locator_type"] == "section"  # no invented page numbers


def test_markdown_headings_become_sections_but_code_comments_do_not(client: TestClient) -> None:
    text = (
        "# Recursion\nA function calls itself.\n```\n# not a heading\n```\n## Base case\nStop here."
    )
    doc = uploaded(client, "notes.md", text.encode(), MD)
    got = passages(client, doc["document_id"])
    assert [p["heading"] for p in got] == ["Recursion", "Base case"]


def test_text_encodings(client: TestClient) -> None:
    for encoding in ("utf-8", "utf-8-sig", "utf-16"):
        doc = uploaded(client, "urdu.txt", "مساوات کو حل کرنا and x² + 1".encode(encoding), TXT)
        assert passages(client, doc["document_id"])[0]["text"] == "مساوات کو حل کرنا and x² + 1"
    doc = uploaded(client, "old.txt", "A naïve café example".encode("cp1252"), TXT)
    assert passages(client, doc["document_id"])[0]["text"] == "A naïve café example"


def test_long_text_is_split_without_losing_words(client: TestClient) -> None:
    words = [f"word{i}" for i in range(1500)]
    doc = uploaded(client, "long.txt", " ".join(words).encode(), TXT)
    got = passages(client, doc["document_id"])
    assert len(got) > 5
    assert all(len(p["text"]) <= document_text.PASSAGE_CHARS for p in got)
    assert " ".join(p["text"] for p in got).split() == words
    assert [p["index"] for p in got] == list(range(len(got)))


def test_clean_keeps_maths_and_fixes_ligatures() -> None:
    assert document_text.clean("coeﬃcient x² − 1\x00\x07\r\n\r\n\r\n\r\nend") == (
        "coefficient x² − 1\n\nend"
    )


# --- Rejected uploads leave nothing behind -----------------------------------------------------


@pytest.mark.parametrize(
    ("name", "content", "ctype", "error_type"),
    [
        ("old.doc", b"\xd0\xcf\x11\xe0 legacy", "application/msword", "unsupported_file_type"),
        ("run.exe", b"MZ....", "application/octet-stream", "unsupported_file_type"),
        ("noextension", LESSON_PDF, PDF, "unsupported_file_type"),
        ("empty.pdf", b"", PDF, "empty_file"),
        ("fake.pdf", b"<html>not a pdf</html>", PDF, "invalid_signature"),
        ("fake.pptx", b"PK\x03\x04 broken zip", PPTX, "invalid_signature"),
        ("word.pptx", make_docx(docx_paragraph("Hello")), PPTX, "invalid_signature"),
        ("binary.txt", b"abc\x00def", TXT, "invalid_signature"),
        ("notes.pdf", LESSON_PDF, "image/png", "content_type_mismatch"),
    ],
)
def test_rejected_files(client, settings, name, content, ctype, error_type) -> None:
    assert_error(upload(client, name, content, ctype), 422, "file", error_type)
    assert stored_files(settings) == []
    assert items(client)["total"] == 0


def test_file_over_the_limit_is_rejected(tmp_path: Path) -> None:
    settings = make_settings(tmp_path, max_document_mb=1)
    with TestClient(create_app(settings)) as client:
        big = b"a" * (1024 * 1024 + 1)
        assert_error(upload(client, "big.txt", big, TXT), 413, "file", "file_too_large")
        # Far over the limit: refused from the Content-Length, before the body is read.
        huge = b"a" * (3 * 1024 * 1024)
        assert_error(upload(client, "huge.txt", huge, TXT), 413, "file", "file_too_large")
    assert stored_files(settings) == []


@pytest.mark.parametrize(
    ("fields", "field"),
    [
        ({"title": "   "}, "title"),
        ({"teacher_id": "tch_nobody"}, "teacher_id"),
        ({"class_id": "cls_nobody"}, "class_id"),
        ({"topic_id": "topic_nobody"}, "topic_id"),
    ],
)
def test_rejected_references(client, settings, fields, field) -> None:
    assert_error(upload(client, **fields), 422, field, "invalid_reference")
    assert stored_files(settings) == []


def test_cannot_upload_into_another_teachers_class(client: TestClient) -> None:
    add_other_teacher(client)
    assert_error(upload(client, class_id="cls_other"), 422, "class_id", "invalid_reference")


def test_unknown_category_is_rejected(client: TestClient) -> None:
    assert upload(client, category="recording").status_code == 422


def test_filename_cannot_escape_storage(client: TestClient, settings: Settings) -> None:
    doc = uploaded(client, "..\\..\\evil.pdf")
    assert doc["original_filename"] == "evil.pdf"
    [path] = stored_files(settings)
    assert path.parent.name == "documents"
    assert path.name == f"{doc['document_id']}.pdf"


# --- Documents that cannot be read --------------------------------------------------------------


@pytest.mark.parametrize(
    ("name", "content", "ctype", "code"),
    [
        ("scan.pdf", make_pdf(["", ""]), PDF, "no_text_found"),
        ("broken.pdf", b"%PDF-1.4\n" + b"garbage " * 50, PDF, "unreadable_file"),
        ("locked.pdf", encrypted_pdf(["Secret text here"], "pw"), PDF, "password_protected"),
        (
            "bad.docx",
            make_zip({"word/document.xml": "<w:document"}),
            DOCX,
            "unreadable_file",
        ),
        (
            "entity.docx",
            make_zip(
                {
                    "word/document.xml": '<!DOCTYPE d [<!ENTITY a "boom">]>'
                    "<d>&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;</d>"
                }
            ),
            DOCX,
            "unreadable_file",
        ),
        ("blank.docx", make_docx(docx_paragraph("")), DOCX, "no_text_found"),
    ],
)
def test_unreadable_documents_fail_clearly_and_keep_the_file(
    client, settings, name, content, ctype, code
) -> None:
    doc = uploaded(client, name, content, ctype)
    assert doc["status"] == "failed"
    assert doc["error"]["code"] == code
    assert doc["error"]["message"]
    assert len(stored_files(settings)) == 1
    response = client.get(
        f"{URL}/documents/{doc['document_id']}/passages", params={"teacher_id": TEACHER}
    )
    assert response.status_code == 409
    assert response.json()["error"]["details"]["reason"] == "not_ready"


def test_pdf_with_only_an_owner_password_can_be_read(client: TestClient) -> None:
    doc = uploaded(client, content=encrypted_pdf(["Readable text on this page"], ""))
    assert doc["status"] == "ready"


def test_zip_bomb_is_refused(client: TestClient, monkeypatch) -> None:
    monkeypatch.setattr(document_text, "MAX_XML_BYTES", 10_000)
    doc = uploaded(client, "bomb.docx", make_docx(docx_paragraph("a" * 200_000)), DOCX)
    assert doc["error"]["code"] == "file_too_complex"


def test_too_many_pages_is_refused(client: TestClient, monkeypatch) -> None:
    monkeypatch.setattr(document_text, "MAX_UNITS", 2)
    doc = uploaded(client, content=make_pdf(["one page", "two page", "three page"]))
    assert doc["error"]["code"] == "document_too_long"
    assert "3 pages" in doc["error"]["message"]


def test_unexpected_error_is_reported_without_details(client: TestClient, monkeypatch) -> None:
    def explode(*_):
        raise RuntimeError("secret path C:/private")

    monkeypatch.setattr(document_text, "extract", explode)
    doc = uploaded(client)
    assert doc["error"]["code"] == "extraction_failed"
    assert "secret" not in doc["error"]["message"]


def test_retry_after_failure(client: TestClient, monkeypatch) -> None:
    with monkeypatch.context() as patch:
        patch.setattr(document_text, "extract", lambda *_: 1 / 0)
        doc = uploaded(client)
    assert doc["status"] == "failed"
    url = f"{URL}/documents/{doc['document_id']}/process"
    response = client.post(url, params={"teacher_id": TEACHER})
    assert response.status_code == 202
    assert response.json()["status"] == "processing"
    assert get(client, doc["document_id"])["status"] == "ready"
    again = client.post(url, params={"teacher_id": TEACHER})
    assert again.status_code == 409
    assert again.json()["error"]["details"]["reason"] == "already_ready"
    assert len(passages(client, doc["document_id"])) == 2  # not duplicated


def test_interrupted_jobs_are_recovered_on_startup(settings: Settings) -> None:
    with TestClient(create_app(settings)) as client:
        doc = uploaded(client)
        with client.app.state.session_factory() as db:
            db.get(LibraryDocumentRow, doc["document_id"]).status = "processing"
            db.commit()
    with TestClient(create_app(settings)) as client:
        recovered = get(client, doc["document_id"])
        assert (recovered["status"], recovered["error"]["code"]) == (
            "failed",
            "processing_interrupted",
        )


def test_reading_a_file_does_not_lock_the_database(client: TestClient, monkeypatch) -> None:
    """Regression guard: other writes must work while a slow document is being read."""
    reading, release = threading.Event(), threading.Event()
    real = document_text.extract

    def slow(path, fmt):
        reading.set()
        release.wait(10)
        return real(path, fmt)

    monkeypatch.setattr(document_text, "extract", slow)
    worker = threading.Thread(target=upload, args=(client,))
    worker.start()
    try:
        assert reading.wait(5)
        db_path = client.app.state.settings.resolved_database_url.removeprefix("sqlite:///")
        with sqlite3.connect(db_path, timeout=0.5) as conn:
            conn.execute("UPDATE topics SET name = name")
    finally:
        release.set()
        worker.join(10)


def test_tables_are_added_to_an_existing_database(settings: Settings) -> None:
    with TestClient(create_app(settings)) as client:
        add_recording(client)
    path = settings.resolved_database_url.removeprefix("sqlite:///")
    with sqlite3.connect(path) as conn:
        conn.execute("DROP TABLE library_passages")
        conn.execute("DROP TABLE library_documents")
    with TestClient(create_app(settings)) as client:
        assert uploaded(client)["status"] == "ready"
        assert "Week 6 recording" in titles(items(client))


# --- Automatic labels ---------------------------------------------------------------------------


def test_topic_and_category_are_detected_and_marked_auto(client: TestClient) -> None:
    doc = uploaded(client, "week6-worksheet.pdf")
    assert (doc["topic_id"], doc["topic_source"]) == (TOPIC, "auto")
    assert (doc["category"], doc["category_source"]) == ("worksheet", "auto")


def test_unrelated_document_gets_no_topic(client: TestClient) -> None:
    pages = ["The French Revolution began in Paris in 1789 with the storming of the Bastille"]
    doc = uploaded(client, content=make_pdf(pages), title="History")
    assert (doc["topic_id"], doc["topic_source"]) == (None, None)


def test_teacher_choices_are_never_replaced(client: TestClient) -> None:
    doc = uploaded(client, "worksheet.pdf", category="reference", topic_id=TOPIC)
    assert (doc["category"], doc["category_source"]) == ("reference", "teacher")
    assert (doc["topic_id"], doc["topic_source"]) == (TOPIC, "teacher")


@pytest.mark.parametrize(
    ("title", "filename", "fmt", "landscape", "text", "expected"),
    [
        ("Homework 3", "a.pdf", "pdf", False, "", "worksheet"),
        ("Unit 2", "syllabus_2026.pdf", "pdf", False, "", "reference"),
        ("Unit 2", "a.pptx", "pptx", False, "", "slides"),
        ("Unit 2", "a.pdf", "pdf", True, "", "slides"),
        ("Unit 2", "a.docx", "docx", False, "Exercise 1: solve these", "worksheet"),
        ("Unit 2", "lecture-notes.pptx", "pptx", False, "", "notes"),
        ("Unit 2", "a.pdf", "pdf", False, "Plain prose", "notes"),
    ],
)
def test_category_rules(title, filename, fmt, landscape, text, expected) -> None:
    extracted = document_text.Extracted([document_text.Unit(1, text)], 1, landscape)
    assert library_labels.detect_category(title, filename, fmt, extracted) == expected


def test_key_terms_prefer_phrases_and_skip_filler() -> None:
    text = "Linear equations are useful. Linear equations again. Elimination and elimination. The"
    assert library_labels.key_terms(text) == ["linear equations", "elimination"]


def test_tied_topics_are_not_guessed() -> None:
    topics = [
        library_labels.TopicLabels("topic_a", "Linear equations", ()),
        library_labels.TopicLabels("topic_b", "Linear graphs", ()),
    ]
    assert library_labels.detect_topic("linear equations and linear graphs", topics) is None
    assert library_labels.detect_topic("linear equations", topics) == "topic_a"


# --- Editing ------------------------------------------------------------------------------------


def patch(client: TestClient, document_id: str, teacher_id=TEACHER, **body):
    return client.patch(f"{URL}/documents/{document_id}", json={"teacher_id": teacher_id, **body})


def test_update_changes_only_the_fields_sent(client: TestClient) -> None:
    doc = uploaded(client)
    body = patch(client, doc["document_id"], title="  Renamed ", category="other").json()
    assert (body["title"], body["category"], body["category_source"]) == (
        "Renamed",
        "other",
        "teacher",
    )
    assert (body["topic_id"], body["topic_source"]) == (TOPIC, "auto")
    body = patch(client, doc["document_id"], topic_id=None, class_id=CLASS).json()
    assert (body["topic_id"], body["topic_source"], body["class_id"]) == (None, "teacher", CLASS)
    body = patch(client, doc["document_id"], class_id=None).json()
    assert body["class_id"] is None


def test_cleared_topic_stays_cleared_after_a_retry(client: TestClient) -> None:
    doc = uploaded(client)
    patch(client, doc["document_id"], topic_id=None)
    settings = client.app.state.settings
    library_service.run_processing(client.app.state.session_factory, settings, doc["document_id"])
    again = get(client, doc["document_id"])
    assert (again["status"], again["topic_id"]) == ("ready", None)
    assert len(passages(client, doc["document_id"])) == 2  # replaced, not duplicated


@pytest.mark.parametrize(
    ("body", "field"),
    [
        ({"title": "  "}, "title"),
        ({"title": None}, "title"),
        ({"category": None}, "category"),
        ({"class_id": "cls_nobody"}, "class_id"),
        ({"topic_id": "topic_nobody"}, "topic_id"),
    ],
)
def test_invalid_updates_change_nothing(client: TestClient, body, field) -> None:
    doc = uploaded(client)
    assert_error(patch(client, doc["document_id"], **body), 422, field, "invalid_reference")
    assert get(client, doc["document_id"]) == doc


# --- Permissions --------------------------------------------------------------------------------


def test_another_teacher_sees_nothing(client: TestClient) -> None:
    add_other_teacher(client)
    add_recording(client)
    doc = uploaded(client)
    document_id = doc["document_id"]
    as_other = {"teacher_id": OTHER}
    for response in (
        client.get(f"{URL}/documents/{document_id}", params=as_other),
        client.get(f"{URL}/documents/{document_id}/passages", params=as_other),
        client.post(f"{URL}/documents/{document_id}/process", params=as_other),
        client.get(f"{URL}/items/{document_id}/file", params=as_other),
        client.get(f"{URL}/items/rec_lib1/file", params=as_other),
        patch(client, document_id, teacher_id=OTHER, title="Stolen"),
        patch(client, document_id, teacher_id=OTHER, class_id="cls_other"),
    ):
        assert response.status_code == 404, response.text
        assert response.json()["error"]["code"] == "not_found"
    assert items(client, teacher_id=OTHER)["total"] == 0
    assert items(client, teacher_id=OTHER, q="elimination")["total"] == 0
    assert get(client, document_id)["title"] == "Elimination lesson"


def test_teacher_id_is_required(client: TestClient) -> None:
    assert client.get(f"{URL}/items").status_code == 422
    assert client.get(f"{URL}/documents/doc_x").status_code == 422
    assert client.get(f"{URL}/documents/doc_x", params={"teacher_id": TEACHER}).status_code == 404


# --- Files --------------------------------------------------------------------------------------


def file_response(client: TestClient, item_id: str, **kwargs):
    return client.get(f"{URL}/items/{item_id}/file", params={"teacher_id": TEACHER}, **kwargs)


def test_pdf_opens_inline_with_safe_headers(client: TestClient) -> None:
    doc = uploaded(client)
    response = file_response(client, doc["document_id"])
    assert response.content == LESSON_PDF
    assert response.headers["content-type"] == PDF
    assert response.headers["content-disposition"].startswith("inline")
    assert response.headers["x-content-type-options"] == "nosniff"


def test_other_documents_download(client: TestClient) -> None:
    doc = uploaded(client, "page.txt", b"<script>alert(1)</script> text", TXT)
    response = file_response(client, doc["document_id"])
    assert response.headers["content-disposition"].startswith("attachment")
    assert response.headers["content-type"].startswith("text/plain")


def test_recording_file_supports_seeking(client: TestClient, settings: Settings) -> None:
    add_recording(client)
    path = settings.resolved_file_storage_dir / "recordings" / "rec_lib1.mp3"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"0123456789")
    response = file_response(client, "rec_lib1", headers={"Range": "bytes=2-4"})
    assert (response.status_code, response.content) == (206, b"234")


def test_missing_file_is_reported(client: TestClient, settings: Settings) -> None:
    doc = uploaded(client)
    stored_files(settings)[0].unlink()
    response = file_response(client, doc["document_id"])
    assert response.status_code == 409
    assert response.json()["error"]["details"]["reason"] == "file_missing"
    assert file_response(client, "doc_unknown").status_code == 404
    assert file_response(client, "stu_demo_ali").status_code == 422


def test_stored_path_outside_storage_is_refused(client: TestClient) -> None:
    doc = uploaded(client)
    with client.app.state.session_factory() as db:
        db.get(LibraryDocumentRow, doc["document_id"]).storage_path = "../../secret.txt"
        db.commit()
    assert file_response(client, doc["document_id"]).status_code == 500


# --- Listing and search -------------------------------------------------------------------------


def test_list_mixes_recordings_and_documents_newest_first(client: TestClient) -> None:
    add_recording(client, status="transcribing")
    uploaded(client, title="A document")
    result = items(client)
    assert titles(result) == ["A document", "Week 6 recording"]
    assert result["total"] == 2
    document, recording = result["items"]
    assert (recording["item_type"], recording["category"]) == ("recording", "recording")
    assert (recording["recording_id"], recording["document_id"]) == ("rec_lib1", None)
    assert recording["status"] == "processing"
    assert document["recording_id"] is None
    assert document["matches"] == []


def test_filters(client: TestClient) -> None:
    add_recording(client, topic_id=TOPIC)
    uploaded(client, "a.txt", b"plain words about nothing else", TXT, title="Loose notes")
    uploaded(client, title="Class sheet", category="worksheet", class_id=CLASS)
    assert titles(items(client, category="recording")) == ["Week 6 recording"]
    assert titles(items(client, category="worksheet")) == ["Class sheet"]
    assert set(titles(items(client, topic_id=TOPIC))) == {"Class sheet", "Week 6 recording"}
    # A document without a class is offered for every class.
    assert len(titles(items(client, class_id=CLASS))) == 3
    assert titles(items(client, class_id="cls_missing")) == ["Loose notes"]
    assert items(client, status="failed")["total"] == 0
    assert items(client, status="ready")["total"] == 3


def test_paging(client: TestClient) -> None:
    for i in range(3):
        uploaded(client, title=f"Doc {i}")
    first, second = items(client, limit=2), items(client, limit=2, offset=2)
    assert (first["total"], len(first["items"]), len(second["items"])) == (3, 2, 1)
    assert titles(first) + titles(second) == ["Doc 2", "Doc 1", "Doc 0"]


def test_search_finds_the_page_and_the_moment(client: TestClient) -> None:
    add_recording(client)
    add_segment(client, "Today we talk about photosynthesis", 1)
    segment = add_segment(client, "Now make the coefficients equal before you subtract", 2)
    doc = uploaded(client, title="Method sheet")
    result = items(client, q="coefficient")
    by_type = {i["item_type"]: i for i in result["items"]}
    [page] = by_type["document"]["matches"]
    assert (page["kind"], page["locator_type"], page["number"]) == ("passage", "page", 2)
    assert "coefficients match" in page["snippet"]
    [moment] = by_type["recording"]["matches"]
    assert (moment["kind"], moment["segment_id"], moment["start_ms"]) == (
        "transcript",
        segment,
        2000,
    )
    assert page["passage_id"].startswith(f"psg_{doc['document_id']}")


def test_search_needs_every_term_and_matches_word_starts(client: TestClient) -> None:
    uploaded(client, title="Lesson sheet")
    assert items(client, q="elimination coefficients")["total"] == 1  # on different pages
    assert items(client, q="elimination photosynthesis")["total"] == 0
    assert items(client, q="efficients")["total"] == 0  # inside a word, not its start
    assert items(client, q="ELIMINAT")["total"] == 1


def test_search_covers_title_filename_and_topic_name(client: TestClient) -> None:
    add_recording(client, topic_id=TOPIC)
    uploaded(client, "fractions_pack.txt", b"some plain text body here", TXT, title="Pack one")
    assert titles(items(client, q="pack one")) == ["Pack one"]
    assert titles(items(client, q="fractions")) == ["Pack one"]
    assert titles(items(client, q="simultaneous")) == ["Week 6 recording"]


def test_title_matches_rank_first(client: TestClient) -> None:
    uploaded(client, "a.txt", b"recursion explained in the title only", TXT, title="Recursion")
    uploaded(client, "b.txt", b"recursion recursion recursion in the text", TXT, title="Other")
    assert titles(items(client, q="recursion")) == ["Recursion", "Other"]


def test_search_uses_stored_views_but_quotes_the_original(client: TestClient) -> None:
    add_recording(client)
    segment = add_segment(client, "صفوں کی تعداد برابر کریں")
    add_rows(
        client,
        TranscriptViewSegmentRow(
            segment_id=segment,
            mode="english",
            recording_id="rec_lib1",
            text="Make the number of rows equal",
            transformation="translated",
            uncertain=False,
        ),
    )
    [item] = items(client, q="rows equal")["items"]
    assert item["matches"][0]["snippet"] == "صفوں کی تعداد برابر کریں"
    assert items(client, q="تعداد")["total"] == 1


def test_search_is_literal_not_a_pattern(client: TestClient) -> None:
    uploaded(client, "a.txt", b"one hundred percent of a_b values", TXT, title="Numbers")
    for q in ("%", "_", "'; DROP TABLE topics; --x", "(((", "..."):
        items(client, q=q)  # never an error
    assert items(client, q="%%%")["total"] == 0
    assert items(client, q="a%b")["total"] == 0
    assert items(client, q="   ")["total"] == 1  # blank = no search
    assert (
        client.get(f"{URL}/items", params={"teacher_id": TEACHER, "q": "x" * 201}).status_code
        == 422
    )


def test_failed_documents_are_listed_and_found_by_title(client: TestClient) -> None:
    uploaded(client, "scan.pdf", make_pdf([""]), PDF, title="Scanned worksheet")
    [item] = items(client, q="scanned")["items"]
    assert (item["status"], item["error"]["code"]) == ("failed", "no_text_found")


def test_at_most_three_matches_per_item(client: TestClient) -> None:
    uploaded(client, content=make_pdf([f"matrix page number {i}" for i in range(6)]))
    [item] = items(client, q="matrix")["items"]
    assert [m["number"] for m in item["matches"]] == [1, 2, 3]


def test_recording_summary_topics_are_key_terms(client: TestClient) -> None:
    summary = {
        "recording_id": "rec_lib1",
        "summary": "s",
        "key_points": [],
        "topics_covered": [{"label": "Recursion", "evidence": []}],
        "created_at": utcnow().isoformat(),
    }
    add_recording(client, summary=summary)
    [item] = items(client, q="recursion")["items"]
    assert item["key_terms"] == ["Recursion"]

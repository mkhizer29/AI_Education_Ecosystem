"""Teaching content library (T01): upload, organise and open documents.

Owner: Khizer. Listing and search across documents and recordings: `library_search.py`.

processing ──► ready
     └──────► failed   (retry: POST .../process; the file is always kept)

- Uploads are validated (references, extension, content type, signature, size) and streamed to disk
  under a server-generated name, exactly like recordings.
- Text extraction runs after the response as an in-process background job. It never holds a
  database transaction while reading the file, and always ends in `ready` or `failed`.
- Background work is not durable: `recover_interrupted` (startup) marks lost jobs `failed`.
- Every read and write needs the owning `teacher_id`; another teacher gets the same 404 as a
  missing item. `teacher_id` is a demo identifier, not a login (S01 replaces it).
"""

import logging
from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path, PurePath
from typing import BinaryIO

from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from app.contracts.common import ErrorInfo
from app.contracts.library import (
    DocumentPassage,
    DocumentPassageList,
    LibraryDocument,
    UpdateDocumentRequest,
)
from app.core.config import Settings
from app.core.errors import AppError, not_found
from app.db.base import new_id, utcnow
from app.db.models import (
    ConceptRow,
    LibraryDocumentRow,
    LibraryPassageRow,
    RecordingRow,
    TopicRow,
)
from app.domains.teacher import document_text, library_labels
from app.domains.teacher.recording_service import (
    GENERIC_CONTENT_TYPES,
    as_utc,
    check_references,
    file_error,
    file_too_large,
    recording_file_path,
    reference_error,
    remove_quietly,
    sanitize_filename,
    storage_root,
    stream_to_disk,
)

logger = logging.getLogger("app.teacher.library")

DOCUMENTS_SUBDIR = "documents"
PDF_SIGNATURE_WINDOW = 1024


@dataclass(frozen=True)
class DocumentFormat:
    extension: str
    label: str
    canonical_type: str
    content_types: frozenset[str]
    locator_type: str


_OFFICE = "application/vnd.openxmlformats-officedocument."
_PPTX = _OFFICE + "presentationml.presentation"
_DOCX = _OFFICE + "wordprocessingml.document"

# Keep in sync with `frontend/src/features/teacher/library/document-validation.ts`.
DOCUMENT_FORMATS: dict[str, DocumentFormat] = {
    f.extension: f
    for f in (
        DocumentFormat("pdf", "PDF", "application/pdf", frozenset({"application/pdf"}), "page"),
        DocumentFormat("pptx", "PowerPoint (.pptx)", _PPTX, frozenset({_PPTX}), "slide"),
        DocumentFormat("docx", "Word (.docx)", _DOCX, frozenset({_DOCX}), "section"),
        DocumentFormat("txt", "text (.txt)", "text/plain", frozenset({"text/plain"}), "section"),
        DocumentFormat(
            "md",
            "Markdown (.md)",
            "text/markdown",
            frozenset({"text/markdown", "text/x-markdown", "text/plain"}),
            "section",
        ),
    )
}
SUPPORTED_LABEL = ", ".join(f.label for f in DOCUMENT_FORMATS.values())


# --- Mapping and lookup ----------------------------------------------------------------------


def error_info(code: str | None, message: str | None) -> ErrorInfo | None:
    return ErrorInfo(code=code, message=message or "") if code else None


def to_contract(row: LibraryDocumentRow) -> LibraryDocument:
    return LibraryDocument(
        document_id=row.id,
        teacher_id=row.teacher_id,
        class_id=row.class_id,
        topic_id=row.topic_id,
        topic_source=row.topic_source,
        category=row.category,
        category_source=row.category_source,
        title=row.title,
        original_filename=row.original_filename,
        format=row.format,
        content_type=row.content_type,
        size_bytes=row.size_bytes,
        status=row.status,
        error=error_info(row.error_code, row.error_message),
        locator_type=DOCUMENT_FORMATS[row.format].locator_type,
        unit_count=row.unit_count,
        key_terms=row.key_terms or [],
        created_at=as_utc(row.created_at),
        updated_at=as_utc(row.updated_at),
    )


def _owned_document(db: Session, document_id: str, teacher_id: str) -> LibraryDocumentRow:
    row = db.get(LibraryDocumentRow, document_id)
    if row is None or row.teacher_id != teacher_id:
        raise not_found("Document", document_id)
    return row


def get_document(db: Session, document_id: str, teacher_id: str) -> LibraryDocument:
    return to_contract(_owned_document(db, document_id, teacher_id))


def _inside_storage(settings: Settings, relative: str) -> Path:
    root = storage_root(settings)
    path = (root / relative).resolve()
    if not path.is_relative_to(root):
        raise AppError(500, "internal_error", "Stored file path is invalid.")
    return path


def _file_missing(status: str) -> AppError:
    return AppError(
        409,
        "conflict",
        "The stored file is missing. Upload it again.",
        {"status": status, "reason": "file_missing"},
    )


# --- Upload ----------------------------------------------------------------------------------


def _resolve_format(filename: str, content_type: str | None) -> DocumentFormat:
    _, dot, extension = filename.rpartition(".")
    extension = extension.lower() if dot else ""
    fmt = DOCUMENT_FORMATS.get(extension)
    if fmt is None:
        old_office = extension in ("doc", "ppt")
        hint = " Save it in the newer Office format first." if old_office else ""
        raise file_error(
            f"Unsupported file type. Upload one of: {SUPPORTED_LABEL}.{hint}",
            "unsupported_file_type",
        )
    declared = (content_type or "").split(";")[0].strip().lower()
    if declared not in fmt.content_types and declared not in GENERIC_CONTENT_TYPES:
        raise file_error(
            f"The file's content type ({declared}) does not match a .{fmt.extension} file.",
            "content_type_mismatch",
        )
    return fmt


def _check_signature(fmt: DocumentFormat, path: Path) -> None:
    """Reject renamed files before they are recorded."""
    if fmt.extension == "pdf":
        with path.open("rb") as stored:
            valid = b"%PDF-" in stored.read(PDF_SIGNATURE_WINDOW)
    elif fmt.extension in ("pptx", "docx"):
        part = document_text.PPTX_MAIN if fmt.extension == "pptx" else document_text.DOCX_MAIN
        valid = document_text.office_part(path, part)
    else:
        try:
            document_text.decode_text(path.read_bytes())
            valid = True
        except document_text.DocumentTextError:
            valid = False
    if not valid:
        raise file_error(
            f"The file does not look like a valid {fmt.label} file.", "invalid_signature"
        )


def create_document(
    db: Session,
    settings: Settings,
    *,
    source: BinaryIO,
    filename: str | None,
    content_type: str | None,
    declared_size: int | None,
    teacher_id: str,
    class_id: str | None,
    title: str,
    topic_id: str | None,
    category: str | None,
) -> LibraryDocument:
    """Validate, store the file, then persist metadata. Leaves nothing behind on failure."""
    title = title.strip()
    if not title:
        raise reference_error("title", "Title must not be blank.")
    check_references(db, teacher_id, class_id, topic_id)
    original_filename = sanitize_filename(filename)
    fmt = _resolve_format(original_filename, content_type)

    max_mb = settings.max_document_mb
    max_bytes = max_mb * 1024 * 1024
    if declared_size is not None and declared_size > max_bytes:
        raise file_too_large(max_mb)

    document_id = new_id("doc")
    relative = PurePath(DOCUMENTS_SUBDIR, f"{document_id}.{fmt.extension}").as_posix()
    destination = _inside_storage(settings, relative)
    destination.parent.mkdir(parents=True, exist_ok=True)
    size_bytes = stream_to_disk(source, destination, max_bytes, max_mb)
    try:
        if size_bytes == 0:
            raise file_error("The file is empty.", "empty_file")
        _check_signature(fmt, destination)
        row = LibraryDocumentRow(
            id=document_id,
            teacher_id=teacher_id,
            class_id=class_id,
            topic_id=topic_id,
            topic_source="teacher" if topic_id else None,
            category=category or "other",  # replaced by the detected category when processed
            category_source="teacher" if category else "auto",
            title=title,
            original_filename=original_filename,
            format=fmt.extension,
            content_type=fmt.canonical_type,
            size_bytes=size_bytes,
            storage_path=relative,
            status="processing",
            key_terms=[],
        )
        db.add(row)
        db.commit()
    except BaseException:
        db.rollback()
        remove_quietly(destination)
        raise
    db.refresh(row)
    logger.info("Stored document %s (%d bytes) for %s", document_id, size_bytes, teacher_id)
    return to_contract(row)


# --- Processing ------------------------------------------------------------------------------


def start_processing(
    db: Session, settings: Settings, document_id: str, teacher_id: str
) -> LibraryDocument:
    """Claim a failed document for another extraction attempt."""
    row = _owned_document(db, document_id, teacher_id)
    if not _inside_storage(settings, row.storage_path).is_file():
        raise _file_missing(row.status)
    claimed = db.execute(
        update(LibraryDocumentRow)
        .where(LibraryDocumentRow.id == document_id, LibraryDocumentRow.status == "failed")
        .values(status="processing", error_code=None, error_message=None, updated_at=utcnow())
    ).rowcount
    db.commit()
    db.refresh(row)
    if claimed != 1:
        ready = row.status == "ready"
        raise AppError(
            409,
            "conflict",
            "This document has already been processed."
            if ready
            else "This document is already being processed.",
            {"status": row.status, "reason": "already_ready" if ready else "already_processing"},
        )
    return to_contract(row)


def _topic_labels(db: Session) -> list[library_labels.TopicLabels]:
    concepts: dict[str, list[str]] = defaultdict(list)
    for c in db.scalars(select(ConceptRow)):
        concepts[c.topic_id].append(c.name)
    return [
        library_labels.TopicLabels(t.id, t.name, tuple(concepts[t.id]))
        for t in db.scalars(select(TopicRow))
    ]


def run_processing(
    session_factory: Callable[[], Session], settings: Settings, document_id: str
) -> None:
    """Background job. Never raises: every outcome is persisted on the document."""
    try:
        with session_factory() as db:
            row = db.get(LibraryDocumentRow, document_id)
            if row is None:
                return
            path, fmt = _inside_storage(settings, row.storage_path), row.format
            title, filename = row.title, row.original_filename
            topics = _topic_labels(db)
        if not path.is_file():
            raise document_text.DocumentTextError(
                "file_missing", "The stored file for this document is missing. Upload it again."
            )
        # No session is open while the file is read, so other writes are never blocked.
        extracted = document_text.extract(path, fmt)
        passages = document_text.split_passages(extracted.units)
        text = extracted.text
        category = library_labels.detect_category(title, filename, fmt, extracted)
        topic_id = library_labels.detect_topic(f"{title}\n{text}", topics)
        found_terms = library_labels.key_terms(text)

        with session_factory() as db:
            row = db.get(LibraryDocumentRow, document_id)
            if row is None:
                return
            db.execute(
                delete(LibraryPassageRow).where(LibraryPassageRow.document_id == document_id)
            )
            db.add_all(
                LibraryPassageRow(
                    id=f"psg_{document_id}_{i:04d}",
                    document_id=document_id,
                    index=i,
                    number=p.number,
                    heading=p.heading,
                    text=p.text,
                )
                for i, p in enumerate(passages)
            )
            if row.category_source == "auto":  # never replaces the teacher's choice
                row.category = category
            if row.topic_source != "teacher":
                row.topic_id = topic_id
                row.topic_source = "auto" if topic_id else None
            row.key_terms = found_terms
            row.unit_count = extracted.unit_count
            row.status = "ready"
            row.error_code = row.error_message = None
            row.updated_at = utcnow()
            db.commit()
        logger.info("Processed %s: %d passages", document_id, len(passages))
    except document_text.DocumentTextError as exc:
        _fail(session_factory, document_id, exc.code, exc.message)
    except Exception:
        logger.exception("Unexpected error while processing %s", document_id)
        _fail(
            session_factory,
            document_id,
            "extraction_failed",
            "An unexpected error occurred while reading this document. Try again.",
        )


def _fail(session_factory: Callable[[], Session], document_id: str, code: str, message: str):
    logger.warning("Processing %s failed: %s", document_id, code)
    with session_factory() as db:
        db.execute(
            update(LibraryDocumentRow)
            .where(LibraryDocumentRow.id == document_id)
            .values(status="failed", error_code=code, error_message=message, updated_at=utcnow())
        )
        db.commit()


def recover_interrupted(session_factory: Callable[[], Session]) -> int:
    """Mark documents left `processing` by a previous server process as failed."""
    with session_factory() as db:
        count = db.execute(
            update(LibraryDocumentRow)
            .where(LibraryDocumentRow.status == "processing")
            .values(
                status="failed",
                error_code="processing_interrupted",
                error_message="Reading this document was interrupted because the server "
                "restarted. Try again.",
                updated_at=utcnow(),
            )
        ).rowcount
        db.commit()
    if count:
        logger.warning("Marked %d document job(s) interrupted", count)
    return count


# --- Edit and read ---------------------------------------------------------------------------


def update_document(db: Session, document_id: str, body: UpdateDocumentRequest) -> LibraryDocument:
    row = _owned_document(db, document_id, body.teacher_id)
    changes = body.model_dump(exclude_unset=True, exclude={"teacher_id"})
    for field in ("title", "category"):
        if field in changes and changes[field] is None:
            raise reference_error(field, f"{field.capitalize()} must not be null.")
    if "title" in changes:
        changes["title"] = changes["title"].strip()
        if not changes["title"]:
            raise reference_error("title", "Title must not be blank.")
    check_references(db, body.teacher_id, changes.get("class_id"), changes.get("topic_id"))
    for field, value in changes.items():
        setattr(row, field, value)
    if "category" in changes:
        row.category_source = "teacher"
    if "topic_id" in changes:
        row.topic_source = "teacher"
    if changes:
        row.updated_at = utcnow()
        db.commit()
        db.refresh(row)
    return to_contract(row)


def get_passages(db: Session, document_id: str, teacher_id: str) -> DocumentPassageList:
    row = _owned_document(db, document_id, teacher_id)
    if row.status != "ready":
        raise AppError(
            409,
            "conflict",
            "The text of this document is not ready yet."
            if row.status == "processing"
            else "No text is available because this document could not be read.",
            {"status": row.status, "reason": "not_ready"},
        )
    locator = DOCUMENT_FORMATS[row.format].locator_type
    rows = db.scalars(
        select(LibraryPassageRow)
        .where(LibraryPassageRow.document_id == document_id)
        .order_by(LibraryPassageRow.index)
    )
    return DocumentPassageList(
        document_id=document_id,
        passages=[
            DocumentPassage(
                passage_id=p.id,
                document_id=document_id,
                index=p.index,
                locator_type=locator,
                number=p.number,
                heading=p.heading,
                text=p.text,
            )
            for p in rows
        ],
    )


@dataclass(frozen=True)
class StoredFile:
    path: Path
    content_type: str
    filename: str
    inline: bool


def get_file(db: Session, settings: Settings, item_id: str, teacher_id: str) -> StoredFile:
    """The original file. PDF, audio and video open in the browser; others download."""
    row: LibraryDocumentRow | RecordingRow
    if item_id.startswith("rec_"):
        recording = db.get(RecordingRow, item_id)
        if recording is None or recording.teacher_id != teacher_id:
            raise not_found("Recording", item_id)
        row, path = recording, recording_file_path(settings, recording)
    else:
        row = _owned_document(db, item_id, teacher_id)
        path = _inside_storage(settings, row.storage_path)
    if not path.is_file():
        raise _file_missing(row.status)
    inline = row.content_type == "application/pdf" or row.content_type.startswith(
        ("audio/", "video/")
    )
    return StoredFile(path, row.content_type, row.original_filename, inline)

"""Lesson recording storage (P07). Owner: Khizer.

Responsibilities:
- validate the upload (owner/class/topic references, file type, signature, size);
- stream the file to local storage under a server-generated name;
- persist metadata in `recordings` and map rows to the `Recording` contract;
- give later steps (P08 transcription) a safe way to open the stored file.

Files live under `settings.resolved_file_storage_dir / "recordings"`. The database stores only the
path *relative* to the storage dir (e.g. `recordings/rec_0123456789abcdef.mp3`); it is never sent
to clients and never derived from the client's filename.

Prototype note: there is no authentication yet. `teacher_id` is a demo identifier sent by the
client, not a credential. The class-ownership check stops honest mistakes, not an attacker.
"""

import logging
import re
import unicodedata
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path, PurePath
from typing import BinaryIO

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.contracts.common import ErrorInfo
from app.contracts.teacher import Recording, RecordingList
from app.core.config import Settings
from app.core.errors import AppError, not_found
from app.db.base import new_id
from app.db.models import ClassRow, RecordingRow, TopicRow, UserRow

logger = logging.getLogger("app.teacher.recordings")

RECORDINGS_SUBDIR = "recordings"
CHUNK_SIZE = 1024 * 1024  # 1 MiB: bounded memory regardless of upload size
SIGNATURE_BYTES = 64


@dataclass(frozen=True)
class MediaFormat:
    extension: str
    label: str
    canonical_type: str
    content_types: frozenset[str]


# The supported subset. Keep in sync with the frontend:
# `frontend/src/features/teacher/recordings/upload-validation.ts`.
SUPPORTED_FORMATS: dict[str, MediaFormat] = {
    f.extension: f
    for f in (
        MediaFormat(
            "mp3",
            "MP3",
            "audio/mpeg",
            frozenset({"audio/mpeg", "audio/mp3", "audio/mpeg3", "audio/x-mpeg-3"}),
        ),
        MediaFormat(
            "wav",
            "WAV",
            "audio/wav",
            frozenset({"audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave"}),
        ),
        MediaFormat(
            "m4a",
            "M4A",
            "audio/mp4",
            frozenset({"audio/mp4", "audio/x-m4a", "audio/m4a", "audio/aac"}),
        ),
        MediaFormat("mp4", "MP4", "video/mp4", frozenset({"video/mp4", "audio/mp4"})),
        MediaFormat("webm", "WebM", "video/webm", frozenset({"video/webm", "audio/webm"})),
    )
}
# Browsers sometimes send these for valid media (e.g. unregistered types on Windows). The extension
# and file signature still have to match, and we store the canonical type instead.
GENERIC_CONTENT_TYPES = frozenset({"", "application/octet-stream"})

SUPPORTED_LABEL = ", ".join(f.label for f in SUPPORTED_FORMATS.values())


def file_error(message: str, error_type: str, status_code: int = 422) -> AppError:
    """Same envelope shape as request validation, pointing at the `file` form field."""
    code = "validation_error" if status_code == 422 else "bad_request"
    return AppError(
        status_code,
        code,
        message,
        {"errors": [{"loc": ["body", "file"], "msg": message, "type": error_type}]},
    )


def file_too_large(max_mb: int) -> AppError:
    return file_error(
        f"The file is larger than the {max_mb} MB upload limit.", "file_too_large", status_code=413
    )


def reference_error(field: str, message: str) -> AppError:
    return AppError(
        422,
        "validation_error",
        message,
        {"errors": [{"loc": ["body", field], "msg": message, "type": "invalid_reference"}]},
    )


# --- Filename and format checks -----------------------------------------------------------


_UNSAFE_CHARS = re.compile(r"[\x00-\x1f\x7f<>:\"/\\|?*]")


def sanitize_filename(raw: str | None) -> str:
    """A display-only version of the client's filename: basename, no control/path characters.

    It is stored as metadata (`original_filename`) and never used to build a filesystem path.
    """
    name = unicodedata.normalize("NFC", raw or "")
    # Take the last component for both separators, so "..\\..\\x.mp3" and "a/b/x.mp3" -> "x.mp3".
    name = PurePath(name.replace("\\", "/")).name
    name = _UNSAFE_CHARS.sub("_", name).strip().strip(".")
    if len(name) > 300:
        stem, dot, ext = name.rpartition(".")
        name = (stem[: 300 - len(ext) - 1] + dot + ext) if dot and len(ext) <= 10 else name[:300]
    return name or "recording"


def _extension(filename: str) -> str:
    _, dot, ext = filename.rpartition(".")
    return ext.lower() if dot else ""


def _matches_signature(extension: str, head: bytes) -> bool:
    """Basic magic-byte check so a renamed text/executable file is not accepted as media."""
    if extension == "mp3":
        # ID3v2 tag, or an MPEG audio frame sync (11 set bits).
        return head.startswith(b"ID3") or (
            len(head) >= 2 and head[0] == 0xFF and (head[1] & 0xE0) == 0xE0
        )
    if extension == "wav":
        return head[:4] == b"RIFF" and head[8:12] == b"WAVE"
    if extension in {"m4a", "mp4"}:
        # ISO base media file: [4-byte box size]["ftyp"][brand].
        return head[4:8] == b"ftyp"
    if extension == "webm":
        # EBML header with DocType "webm".
        return head.startswith(b"\x1a\x45\xdf\xa3") and b"webm" in head
    return False


def resolve_format(filename: str, content_type: str | None) -> tuple[MediaFormat, str]:
    """Return the media format and the content type to store, or raise a 422 file error."""
    fmt = SUPPORTED_FORMATS.get(_extension(filename))
    if fmt is None:
        raise file_error(
            f"Unsupported file type. Upload one of: {SUPPORTED_LABEL}.", "unsupported_file_type"
        )
    declared = (content_type or "").split(";")[0].strip().lower()
    if declared in fmt.content_types:
        return fmt, declared
    if declared in GENERIC_CONTENT_TYPES:
        return fmt, fmt.canonical_type
    raise file_error(
        f"The file's content type ({declared}) does not match a .{fmt.extension} file.",
        "content_type_mismatch",
    )


# --- Storage -------------------------------------------------------------------------------


def storage_root(settings: Settings) -> Path:
    return settings.resolved_file_storage_dir.resolve()


def recording_file_path(settings: Settings, row: RecordingRow) -> Path:
    """Absolute path of a stored recording, for internal use (P08 transcription).

    Raises if the stored relative path would escape the storage directory.
    """
    root = storage_root(settings)
    path = (root / row.storage_path).resolve()
    if not path.is_relative_to(root):
        raise AppError(500, "internal_error", "Stored recording path is invalid.")
    return path


def remove_quietly(path: Path) -> None:
    try:
        path.unlink(missing_ok=True)
    except OSError:
        logger.warning("Could not remove partial upload %s", path, exc_info=True)


def stream_to_disk(source: BinaryIO, destination: Path, max_bytes: int, max_mb: int) -> int:
    """Copy `source` to a new file in bounded chunks. Returns the byte count.

    The destination is created exclusively (never overwrites) and removed on any failure.
    """
    written = 0
    # Exclusive create: raises FileExistsError (and touches nothing) if the name is taken.
    out = destination.open("xb")
    try:
        with out:
            while chunk := source.read(CHUNK_SIZE):
                written += len(chunk)
                if written > max_bytes:
                    raise file_too_large(max_mb)
                out.write(chunk)
    except BaseException:
        remove_quietly(destination)  # only reached once *we* created the file
        raise
    return written


# --- Queries -------------------------------------------------------------------------------


def as_utc(value: datetime) -> datetime:
    """SQLite drops tzinfo; every stored timestamp is UTC (see `utcnow`)."""
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def to_contract(row: RecordingRow) -> Recording:
    error = (
        ErrorInfo(code=row.error_code, message=row.error_message or "") if row.error_code else None
    )
    return Recording(
        recording_id=row.id,
        teacher_id=row.teacher_id,
        class_id=row.class_id,
        topic_id=row.topic_id,
        title=row.title,
        original_filename=row.original_filename,
        content_type=row.content_type,
        size_bytes=row.size_bytes,
        duration_ms=row.duration_ms,
        status=row.status,
        error=error,
        created_at=as_utc(row.created_at),
        updated_at=as_utc(row.updated_at),
    )


def get_recording_row(db: Session, recording_id: str) -> RecordingRow:
    row = db.get(RecordingRow, recording_id)
    if row is None:
        raise not_found("Recording", recording_id)
    return row


def get_recording(db: Session, recording_id: str) -> Recording:
    return to_contract(get_recording_row(db, recording_id))


def list_recordings(
    db: Session, teacher_id: str | None = None, class_id: str | None = None
) -> RecordingList:
    query = select(RecordingRow)
    if teacher_id:
        query = query.where(RecordingRow.teacher_id == teacher_id)
    if class_id:
        query = query.where(RecordingRow.class_id == class_id)
    query = query.order_by(RecordingRow.created_at.desc(), RecordingRow.id.desc())
    return RecordingList(recordings=[to_contract(r) for r in db.scalars(query)])


# --- Upload --------------------------------------------------------------------------------


def check_references(
    db: Session, teacher_id: str, class_id: str | None, topic_id: str | None
) -> None:
    teacher = db.get(UserRow, teacher_id)
    if teacher is None or teacher.role != "teacher":
        raise reference_error("teacher_id", f"Teacher '{teacher_id}' was not found.")
    if class_id is not None:
        klass = db.get(ClassRow, class_id)
        if klass is None:
            raise reference_error("class_id", f"Class '{class_id}' was not found.")
        if klass.teacher_id != teacher_id:
            raise reference_error(
                "class_id", f"Class '{class_id}' does not belong to teacher '{teacher_id}'."
            )
    if topic_id is not None and db.get(TopicRow, topic_id) is None:
        raise reference_error("topic_id", f"Topic '{topic_id}' was not found.")


def create_recording(
    db: Session,
    settings: Settings,
    *,
    source: BinaryIO,
    filename: str | None,
    content_type: str | None,
    declared_size: int | None,
    teacher_id: str,
    class_id: str,
    title: str,
    topic_id: str | None,
) -> Recording:
    """Validate, store the file, then persist metadata. Leaves no file or row behind on failure."""
    title = title.strip()
    if not title:
        raise reference_error("title", "Title must not be blank.")
    check_references(db, teacher_id, class_id, topic_id)

    original_filename = sanitize_filename(filename)
    fmt, stored_type = resolve_format(original_filename, content_type)

    max_bytes = settings.max_upload_mb * 1024 * 1024
    if declared_size is not None and declared_size > max_bytes:
        raise file_too_large(settings.max_upload_mb)

    head = source.read(SIGNATURE_BYTES)
    if not head:
        raise file_error("The file is empty.", "empty_file")
    if not _matches_signature(fmt.extension, head):
        raise file_error(
            f"The file does not look like a valid {fmt.label} recording.", "invalid_signature"
        )
    source.seek(0)

    recording_id = new_id("rec")
    relative = PurePath(RECORDINGS_SUBDIR, f"{recording_id}.{fmt.extension}").as_posix()
    root = storage_root(settings)
    destination = (root / relative).resolve()
    if not destination.is_relative_to(root):  # defence in depth; the name is server-generated
        raise AppError(500, "internal_error", "Could not determine a safe storage path.")
    destination.parent.mkdir(parents=True, exist_ok=True)

    size_bytes = stream_to_disk(source, destination, max_bytes, settings.max_upload_mb)

    row = RecordingRow(
        id=recording_id,
        teacher_id=teacher_id,
        class_id=class_id,
        topic_id=topic_id,
        title=title,
        original_filename=original_filename,
        content_type=stored_type,
        size_bytes=size_bytes,
        duration_ms=None,  # measured by P08 during processing
        storage_path=relative,
        status="uploaded",
    )
    try:
        db.add(row)
        db.commit()
    except BaseException:
        db.rollback()
        remove_quietly(destination)
        raise
    db.refresh(row)
    logger.info("Stored recording %s (%d bytes) for %s", recording_id, size_bytes, teacher_id)
    return to_contract(row)

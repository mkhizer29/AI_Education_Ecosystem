"""Annotation layer on paper pages (E02, FYP-29). Owner: Khizer.

Each page of a student's paper session has its own list of marks (pen, highlighter, underline,
typed text) in page units, so marks line up at any zoom. A save replaces the page's marks and
carries the page `version` (409 when another tab saved first), like the session itself.

Undo/redo is a client concern: the server stores the result. Submitting a snapshot freezes one
page's marks (and an optional PNG of the page) for later interpretation (E03); a snapshot never
changes afterwards.
"""

import base64
import binascii
import logging
from dataclasses import dataclass
from pathlib import Path, PurePath

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.contracts.papers import (
    MAX_SNAPSHOT_IMAGE_BYTES,
    InkSnapshot,
    InkSnapshotList,
    PaperInk,
    PaperMark,
    PaperPageInk,
    SavePageInkRequest,
    SubmitInkSnapshotRequest,
)
from app.core.config import Settings
from app.core.errors import AppError, not_found
from app.db.base import new_id, utcnow
from app.db.models import PaperInkPageRow, PaperInkSnapshotRow, PaperQuestionRow, PaperRow
from app.domains.papers import service
from app.domains.teacher.recording_service import (
    as_utc,
    reference_error,
    remove_quietly,
    storage_root,
)

logger = logging.getLogger("app.papers.ink")

SNAPSHOTS_SUBDIR = "paper-snapshots"
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


def _page_contract(row: PaperInkPageRow) -> PaperPageInk:
    return PaperPageInk(
        page=row.page,
        marks=[PaperMark.model_validate(m) for m in row.marks or []],
        page_height=row.page_height,
        version=row.version,
        updated_at=as_utc(row.updated_at),
    )


def _snapshot_contract(row: PaperInkSnapshotRow) -> InkSnapshot:
    return InkSnapshot(
        snapshot_id=row.id,
        session_id=row.session_id,
        paper_id=row.paper_id,
        student_id=row.student_id,
        page=row.page,
        paper_question_id=row.paper_question_id,
        page_height=row.page_height,
        marks=[PaperMark.model_validate(m) for m in row.marks or []],
        has_image=row.image_path is not None,
        status=row.status,
        created_at=as_utc(row.created_at),
    )


def _open_session(db: Session, session_id: str, student_id: str) -> PaperRow:
    """The session's paper, if the session is the student's, still in progress (E05), and the
    paper is still published."""
    session = service.owned_session(db, session_id, student_id)
    service.require_in_progress(session)
    return service.viewable(db, session.paper_id, None)


def _check_page(paper: PaperRow, page: int, field: str = "page") -> None:
    if page > paper.page_count:
        raise reference_error(field, f"Page {page} is past the end ({paper.page_count}).")


def get_ink(db: Session, session_id: str, student_id: str) -> PaperInk:
    service.owned_session(db, session_id, student_id)
    rows = db.scalars(
        select(PaperInkPageRow)
        .where(PaperInkPageRow.session_id == session_id)
        .order_by(PaperInkPageRow.page)
    )
    return PaperInk(session_id=session_id, pages=[_page_contract(r) for r in rows])


def _stale(current: int | None) -> AppError:
    return AppError(
        409,
        "conflict",
        "These marks were changed in another tab or device. Reload to see the latest.",
        {"reason": "stale_version", "current_version": current},
    )


def save_page(db: Session, session_id: str, page: int, body: SavePageInkRequest) -> PaperPageInk:
    paper = _open_session(db, session_id, body.student_id)
    _check_page(paper, page)
    ids = [m.mark_id for m in body.marks]
    if len(ids) != len(set(ids)):
        raise reference_error("marks", "Each mark needs its own mark_id.")
    marks = [m.model_dump(mode="json") for m in body.marks]
    row = db.scalar(
        select(PaperInkPageRow).where(
            PaperInkPageRow.session_id == session_id, PaperInkPageRow.page == page
        )
    )
    if row is None:
        if body.version is not None:
            raise _stale(None)
        row = PaperInkPageRow(
            id=f"ink_{session_id.removeprefix('psn_')}_{page:03d}",
            session_id=session_id,
            page=page,
            page_height=body.page_height,
            marks=marks,
            version=1,
            updated_at=utcnow(),
        )
        db.add(row)
        try:
            db.commit()
        except IntegrityError:  # another tab saved this page's first version at the same time
            db.rollback()
            raise _stale(1) from None
    else:
        if body.version != row.version:
            raise _stale(row.version)
        result = db.execute(
            update(PaperInkPageRow)
            .where(PaperInkPageRow.id == row.id, PaperInkPageRow.version == body.version)
            .values(
                marks=marks,
                page_height=body.page_height,
                version=row.version + 1,
                updated_at=utcnow(),
            )
        )
        if result.rowcount != 1:
            db.rollback()
            raise _stale(None)
        db.commit()
        db.refresh(row)
    logger.info(
        "paper.ink_saved session=%s page=%d marks=%d version=%d",
        session_id,
        page,
        len(marks),
        row.version,
    )
    return _page_contract(row)


def _decode_png(encoded: str) -> bytes:
    def bad(message: str) -> AppError:
        return reference_error("image_png_base64", message)

    if encoded.startswith("data:"):
        _, _, encoded = encoded.partition(",")
    if len(encoded) > MAX_SNAPSHOT_IMAGE_BYTES * 4 // 3 + 4:
        raise bad("The page image is too large.")
    try:
        data = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError):
        raise bad("The page image is not valid base64.") from None
    if len(data) > MAX_SNAPSHOT_IMAGE_BYTES:
        raise bad("The page image is too large.")
    if not data.startswith(PNG_SIGNATURE):
        raise bad("The page image must be a PNG.")
    return data


def submit_snapshot(
    db: Session, settings: Settings, session_id: str, body: SubmitInkSnapshotRequest
) -> InkSnapshot:
    session = service.owned_session(db, session_id, body.student_id)
    if service.settings_of(session).instant_feedback is False and session.status == "in_progress":
        raise AppError(
            409,
            "conflict",
            "Your working is checked after you submit"
            + (" the exam." if session.mode == "exam" else "."),
            {"reason": "feedback_after_submit", "mode": session.mode},
        )
    paper = service.viewable(db, session.paper_id, None)
    _check_page(paper, body.page)
    if body.paper_question_id is not None:
        question = db.get(PaperQuestionRow, body.paper_question_id)
        if question is None or question.paper_id != paper.id:
            raise reference_error(
                "paper_question_id", f"Question '{body.paper_question_id}' is not on this paper."
            )
    page = db.scalar(
        select(PaperInkPageRow).where(
            PaperInkPageRow.session_id == session_id, PaperInkPageRow.page == body.page
        )
    )
    if page is None or not page.marks:
        raise AppError(
            409,
            "conflict",
            "There are no saved marks on this page to send.",
            {"reason": "no_marks", "page": body.page},
        )
    image = _decode_png(body.image_png_base64) if body.image_png_base64 else None

    snapshot_id = new_id("snap")
    relative: str | None = None
    destination: Path | None = None
    if image is not None:
        relative = PurePath(SNAPSHOTS_SUBDIR, f"{snapshot_id}.png").as_posix()
        destination = (storage_root(settings) / relative).resolve()
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(image)
    try:
        row = PaperInkSnapshotRow(
            id=snapshot_id,
            session_id=session_id,
            paper_id=paper.id,
            student_id=body.student_id,
            page=body.page,
            paper_question_id=body.paper_question_id,
            page_height=page.page_height,
            marks=list(page.marks),
            image_path=relative,
            status="submitted",
            created_at=utcnow(),
        )
        db.add(row)
        db.commit()
    except BaseException:
        db.rollback()
        if destination is not None:
            remove_quietly(destination)
        raise
    logger.info(
        "paper.ink_snapshot_submitted snapshot=%s session=%s page=%d marks=%d image=%s",
        snapshot_id,
        session_id,
        body.page,
        len(row.marks),
        image is not None,
    )
    return _snapshot_contract(row)


def list_snapshots(db: Session, session_id: str, student_id: str) -> InkSnapshotList:
    service.owned_session(db, session_id, student_id)
    rows = db.scalars(
        select(PaperInkSnapshotRow)
        .where(PaperInkSnapshotRow.session_id == session_id)
        .order_by(PaperInkSnapshotRow.created_at)
    )
    return InkSnapshotList(snapshots=[_snapshot_contract(r) for r in rows])


@dataclass(frozen=True)
class SnapshotImage:
    path: Path


def snapshot_image(
    db: Session, settings: Settings, snapshot_id: str, student_id: str
) -> SnapshotImage:
    row = db.get(PaperInkSnapshotRow, snapshot_id)
    if row is None or row.student_id != student_id:
        raise not_found("Snapshot", snapshot_id)
    if row.image_path is None:
        raise AppError(409, "conflict", "This snapshot has no image.", {"reason": "no_image"})
    root = storage_root(settings).resolve()
    path = (root / row.image_path).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        raise AppError(
            409, "conflict", "The snapshot image is missing.", {"reason": "file_missing"}
        )
    return SnapshotImage(path)

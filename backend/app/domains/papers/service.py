"""Past-paper studio (E01, FYP-28): papers, their question map and student sessions.

Owner: Khizer.

Papers
    draft ──publish (licensing gate)──► published ──► withdrawn
    Students list, open and download only `published` papers. Anything else is a 403
    `forbidden` with `reason: paper_not_permitted`, so a copyrighted paper is never served
    without a recorded permission. The uploading teacher can still open their own drafts.

Sessions
    One unfinished session per student, paper and mode (`guided` practice or a timed `exam`,
    E05). `start_session` returns it, so a student who leaves and comes back resumes on the
    same page with the same answers; once submitted, starting again makes the next attempt.
    Every save carries the `version` it is based on; a stale version (another tab saved first)
    is a 409 instead of silently overwriting newer answers. An exam past its deadline is
    submitted by the server the next time it is read (`submit_reason: time_up`), and a
    submitted session takes no more edits.

`student_id`/`teacher_id` are demo identifiers, not a login (S01 replaces them).
"""

import json
import logging
from dataclasses import dataclass
from datetime import timedelta
from pathlib import Path, PurePath
from typing import BinaryIO

from pydantic import ValidationError
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.contracts.papers import (
    EXAM_GRACE_SECONDS,
    Paper,
    PaperAnswer,
    PaperList,
    PaperMetadataInput,
    PaperProgress,
    PaperQuestion,
    PaperSession,
    PaperSessionSettings,
    PaperSource,
    PaperSummary,
    QuestionRegion,
    SavePaperSessionRequest,
    StartPaperSessionRequest,
    UpdatePaperSessionSettings,
)
from app.core.config import BACKEND_DIR, Settings
from app.core.errors import AppError, not_found
from app.db.base import new_id, utcnow
from app.db.models import (
    PaperQuestionRow,
    PaperRow,
    PaperSessionRow,
    QualificationRow,
    QuestionRow,
    SubjectRow,
    TopicRow,
    UserRow,
)
from app.domains.papers import licensing
from app.domains.teacher.recording_service import (
    GENERIC_CONTENT_TYPES,
    as_utc,
    file_error,
    file_too_large,
    reference_error,
    remove_quietly,
    sanitize_filename,
    storage_root,
    stream_to_disk,
)

logger = logging.getLogger("app.papers")

SEED_FILES_DIR = BACKEND_DIR / "seed" / "papers"
UPLOADS_SUBDIR = "papers"
MAX_PDF_PAGES = 200
PDF_SIGNATURE_WINDOW = 1024


# --- Mapping ---------------------------------------------------------------------------------


def _questions(db: Session, paper_id: str) -> list[PaperQuestionRow]:
    return list(
        db.scalars(
            select(PaperQuestionRow)
            .where(PaperQuestionRow.paper_id == paper_id)
            .order_by(PaperQuestionRow.position)
        )
    )


def _question_contract(row: PaperQuestionRow) -> PaperQuestion:
    return PaperQuestion(
        paper_question_id=row.id,
        number=row.number,
        page=row.page,
        marks=row.marks,
        question_id=row.question_id,
        topic_id=row.topic_id,
        prompt=row.prompt,
        prompt_latex=row.prompt_latex,
        region=QuestionRegion.model_validate(row.region) if row.region else None,
    )


def _progress(session: PaperSessionRow | None) -> PaperProgress | None:
    if session is None:
        return None
    answered = sum(1 for a in (session.answers or {}).values() if a.get("text", "").strip())
    return PaperProgress(
        session_id=session.id,
        mode=session.mode,
        status=session.status,
        current_page=session.current_page,
        answered_count=answered,
        updated_at=as_utc(session.updated_at),
    )


def _summary_fields(row: PaperRow, questions: list[PaperQuestionRow]) -> dict:
    return {
        "paper_id": row.id,
        "title": row.title,
        "series": row.series,
        "board_id": row.board_id,
        "subject_id": row.subject_id,
        "topic_ids": row.topic_ids or [],
        "format": row.format,
        "status": row.status,
        "page_count": row.page_count,
        "question_count": len(questions),
        "total_marks": sum(q.marks for q in questions),
        "duration_minutes": row.duration_minutes,
        "source": PaperSource.model_validate(row.source),
    }


def to_paper(db: Session, row: PaperRow) -> Paper:
    questions = _questions(db, row.id)
    return Paper(
        **_summary_fields(row, questions),
        instructions=row.instructions or [],
        questions=[_question_contract(q) for q in questions],
    )


def _session_contract(db: Session, row: PaperSessionRow) -> PaperSession:
    order = {q.id: q.position for q in _questions(db, row.paper_id)}
    answers = sorted(
        (
            PaperAnswer(paper_question_id=pq_id, text=a["text"], updated_at=a["updated_at"])
            for pq_id, a in (row.answers or {}).items()
            if pq_id in order
        ),
        key=lambda a: order[a.paper_question_id],
    )
    from app.domains.papers import assignment_service  # noqa: PLC0415 (circular)

    assignment = assignment_service.for_session(db, row.id)
    return PaperSession(
        session_id=row.id,
        paper_id=row.paper_id,
        student_id=row.student_id,
        current_page=row.current_page,
        zoom=row.zoom,
        answers=answers,
        saved_pages=sorted(row.saved_pages or []),
        version=row.version,
        mode=row.mode,
        attempt=row.attempt,
        status=row.status,
        settings=settings_of(row),
        started_at=as_utc(row.started_at),
        deadline_at=as_utc(row.deadline_at) if row.deadline_at else None,
        time_remaining_seconds=_remaining(row),
        submitted_at=as_utc(row.submitted_at) if row.submitted_at else None,
        submit_reason=row.submit_reason,
        assignment_id=assignment.id if assignment else None,
        assigned_question_ids=list(assignment.question_ids or []) if assignment else [],
        created_at=as_utc(row.created_at),
        updated_at=as_utc(row.updated_at),
    )


# --- Lookup and access -----------------------------------------------------------------------


def _paper(db: Session, paper_id: str) -> PaperRow:
    row = db.get(PaperRow, paper_id)
    if row is None:
        raise not_found("Paper", paper_id)
    return row


def viewable(db: Session, paper_id: str, teacher_id: str | None) -> PaperRow:
    """Published papers for everyone; drafts only for the teacher who uploaded them."""
    row = _paper(db, paper_id)
    if row.status == "published":
        return row
    if teacher_id is not None and row.created_by == teacher_id:
        return row
    raise licensing.not_permitted(paper_id, row.status)


def _check_user(db: Session, user_id: str, role: str, field: str) -> None:
    user = db.get(UserRow, user_id)
    if user is None or user.role != role:
        raise reference_error(field, f"{role.capitalize()} '{user_id}' was not found.")


# --- Papers ----------------------------------------------------------------------------------


def list_papers(
    db: Session,
    *,
    student_id: str | None = None,
    subject_id: str | None = None,
    topic_id: str | None = None,
) -> PaperList:
    """Published papers only, newest series last. With `student_id`, each carries progress."""
    if student_id is not None:
        _check_user(db, student_id, "student", "student_id")
    query = select(PaperRow).where(PaperRow.status == "published")
    if subject_id is not None:
        query = query.where(PaperRow.subject_id == subject_id)
    rows = [
        r
        for r in db.scalars(query.order_by(PaperRow.title, PaperRow.series))
        if topic_id is None or topic_id in (r.topic_ids or [])
    ]
    sessions: dict[str, PaperSessionRow] = {}
    if student_id is not None and rows:
        # The unfinished session the student touched last, else their latest finished one.
        for s in db.scalars(
            select(PaperSessionRow)
            .where(
                PaperSessionRow.student_id == student_id,
                PaperSessionRow.paper_id.in_([r.id for r in rows]),
            )
            .order_by(PaperSessionRow.updated_at)
        ):
            current = sessions.get(s.paper_id)
            if current is None or s.status == "in_progress" or current.status != "in_progress":
                sessions[s.paper_id] = s
    return PaperList(
        papers=[
            PaperSummary(
                **_summary_fields(r, _questions(db, r.id)), progress=_progress(sessions.get(r.id))
            )
            for r in rows
        ]
    )


def get_paper(db: Session, paper_id: str, teacher_id: str | None = None) -> Paper:
    return to_paper(db, viewable(db, paper_id, teacher_id))


@dataclass(frozen=True)
class StoredPaperFile:
    path: Path
    filename: str


def _file_path(settings: Settings, row: PaperRow) -> Path:
    root = (SEED_FILES_DIR if row.file_root == "seed" else storage_root(settings)).resolve()
    path = (root / (row.storage_path or "")).resolve()
    if not path.is_relative_to(root) or path == root:
        raise AppError(500, "internal_error", "Stored paper path is invalid.")
    return path


def get_paper_file(
    db: Session, settings: Settings, paper_id: str, teacher_id: str | None = None
) -> StoredPaperFile:
    row = viewable(db, paper_id, teacher_id)
    if row.format != "pdf":
        raise AppError(
            409,
            "conflict",
            "This paper has no PDF. Its pages are built from its questions.",
            {"paper_id": paper_id, "format": row.format},
        )
    path = _file_path(settings, row)
    if not path.is_file():
        logger.error("Paper %s: stored PDF is missing", paper_id)
        raise AppError(
            409,
            "conflict",
            "The PDF for this paper is missing. Ask your teacher to upload it again.",
            {"paper_id": paper_id, "reason": "file_missing"},
        )
    return StoredPaperFile(path, row.original_filename or f"{paper_id}.pdf")


def pdf_page_count(path: Path) -> int:
    """Page count of a PDF, or a 422 that says why it can't be used."""
    from pypdf import PdfReader

    try:
        with path.open("rb") as source:
            reader = PdfReader(source)
            if reader.is_encrypted and not reader.decrypt(""):
                raise file_error(
                    "This PDF is password-protected. Upload a copy without a password.",
                    "password_protected",
                )
            count = len(reader.pages)
    except AppError:
        raise
    except Exception as exc:  # pypdf raises many types for malformed files
        raise file_error("The PDF could not be read. It may be damaged.", "invalid_pdf") from exc
    if count < 1:
        raise file_error("The PDF has no pages.", "invalid_pdf")
    if count > MAX_PDF_PAGES:
        raise file_error(f"Papers can have at most {MAX_PDF_PAGES} pages.", "too_many_pages")
    return count


def _parse_metadata(raw: str) -> PaperMetadataInput:
    try:
        return PaperMetadataInput.model_validate(json.loads(raw))
    except (json.JSONDecodeError, ValidationError) as exc:
        errors = (
            [
                {"loc": ["body", "metadata", *e["loc"]], "msg": e["msg"], "type": e["type"]}
                for e in exc.errors()
            ]
            if isinstance(exc, ValidationError)
            else [{"loc": ["body", "metadata"], "msg": "Not valid JSON.", "type": "json_invalid"}]
        )
        raise AppError(
            422, "validation_error", "The paper details are not valid.", {"errors": errors}
        ) from exc


def resolve_board(db: Session, subject_id: str) -> str:
    subject = db.get(SubjectRow, subject_id)
    if subject is None:
        raise reference_error("subject_id", f"Subject '{subject_id}' was not found.")
    qualification = db.get(QualificationRow, subject.qualification_id)
    assert qualification is not None  # FK
    return qualification.board_id


def build_question_rows(
    db: Session, paper_id: str, page_count: int, questions: list
) -> list[PaperQuestionRow]:
    """Validate a question map against the paper and the curriculum, then build its rows.

    `questions` are `PaperQuestionInput`-shaped objects (seed entries share the fields).
    """
    numbers: set[str] = set()
    rows: list[PaperQuestionRow] = []
    for position, q in enumerate(questions):
        where = f"questions[{position}]"
        if q.number in numbers:
            raise reference_error(where, f"Question number '{q.number}' is used twice.")
        numbers.add(q.number)
        if q.page > page_count:
            raise reference_error(
                where, f"Question {q.number} is on page {q.page}, but the paper has {page_count}."
            )
        linked = db.get(QuestionRow, q.question_id) if q.question_id else None
        if q.question_id and linked is None:
            raise reference_error(where, f"Question '{q.question_id}' was not found.")
        rows.append(
            PaperQuestionRow(
                id=f"pq_{paper_id.removeprefix('paper_')}_{position + 1:02d}",
                paper_id=paper_id,
                position=position,
                number=q.number,
                page=q.page,
                marks=q.marks,
                question_id=q.question_id,
                topic_id=linked.topic_id if linked else None,
                prompt=linked.prompt if linked else None,
                prompt_latex=linked.prompt_latex if linked else None,
                region=q.region.model_dump() if q.region else None,
            )
        )
    return rows


def check_topics(db: Session, topic_ids: list[str]) -> None:
    for topic_id in topic_ids:
        if db.get(TopicRow, topic_id) is None:
            raise reference_error("topic_ids", f"Topic '{topic_id}' was not found.")


def create_paper(
    db: Session,
    settings: Settings,
    *,
    source: BinaryIO,
    filename: str | None,
    content_type: str | None,
    declared_size: int | None,
    teacher_id: str,
    metadata: str,
) -> Paper:
    """Store an uploaded PDF paper as a `draft`. Publishing is a separate, gated step."""
    _check_user(db, teacher_id, "teacher", "teacher_id")
    details = _parse_metadata(metadata)
    board_id = resolve_board(db, details.subject_id)
    check_topics(db, details.topic_ids)

    original_filename = sanitize_filename(filename)
    if not original_filename.lower().endswith(".pdf"):
        raise file_error("Papers must be uploaded as PDF files.", "unsupported_file_type")
    declared = (content_type or "").split(";")[0].strip().lower()
    if declared != "application/pdf" and declared not in GENERIC_CONTENT_TYPES:
        raise file_error(
            f"The file's content type ({declared}) is not a PDF.", "content_type_mismatch"
        )
    max_mb = settings.max_document_mb
    max_bytes = max_mb * 1024 * 1024
    if declared_size is not None and declared_size > max_bytes:
        raise file_too_large(max_mb)

    paper_id = new_id("paper")
    relative = PurePath(UPLOADS_SUBDIR, f"{paper_id}.pdf").as_posix()
    destination = (storage_root(settings) / relative).resolve()
    destination.parent.mkdir(parents=True, exist_ok=True)
    size_bytes = stream_to_disk(source, destination, max_bytes, max_mb)
    try:
        if size_bytes == 0:
            raise file_error("The file is empty.", "empty_file")
        with destination.open("rb") as stored:
            if b"%PDF-" not in stored.read(PDF_SIGNATURE_WINDOW):
                raise file_error("The file does not look like a valid PDF.", "invalid_signature")
        page_count = pdf_page_count(destination)
        question_rows = build_question_rows(db, paper_id, page_count, details.questions)
        db.add(
            PaperRow(
                id=paper_id,
                title=details.title.strip(),
                series=details.series.strip(),
                board_id=board_id,
                subject_id=details.subject_id,
                topic_ids=details.topic_ids,
                format="pdf",
                status="draft",
                page_count=page_count,
                duration_minutes=details.duration_minutes,
                instructions=details.instructions,
                source=details.source.model_dump(mode="json"),
                created_by=teacher_id,
                file_root="uploads",
                storage_path=relative,
                original_filename=original_filename,
                size_bytes=size_bytes,
            )
        )
        db.flush()
        db.add_all(question_rows)
        db.commit()
    except BaseException:
        db.rollback()
        remove_quietly(destination)
        raise
    logger.info(
        "paper.uploaded paper=%s teacher=%s pages=%d questions=%d source=%s",
        paper_id,
        teacher_id,
        page_count,
        len(question_rows),
        details.source.kind,
    )
    return get_paper(db, paper_id, teacher_id)


def publish_paper(db: Session, paper_id: str, teacher_id: str) -> Paper:
    """Make a draft visible to students, if its source passes the licensing gate."""
    row = _paper(db, paper_id)
    if row.created_by != teacher_id:
        # Same answer as a missing paper: teachers can't probe each other's drafts.
        raise not_found("Paper", paper_id)
    if row.status == "published":
        return to_paper(db, row)
    licensing.require_publishable(paper_id, PaperSource.model_validate(row.source))
    row.status = "published"
    row.published_at = utcnow()
    db.commit()
    logger.info("paper.published paper=%s teacher=%s", paper_id, teacher_id)
    return to_paper(db, row)


# --- Sessions --------------------------------------------------------------------------------


def settings_of(row: PaperSessionRow) -> PaperSessionSettings:
    if row.mode == "exam":
        return PaperSessionSettings(hints_allowed=False, instant_feedback=False)
    return PaperSessionSettings.model_validate(row.settings or {})


def _remaining(row: PaperSessionRow) -> int | None:
    if row.mode != "exam" or row.status != "in_progress" or row.deadline_at is None:
        return None
    return max(0, int((as_utc(row.deadline_at) - utcnow()).total_seconds()))


def _expire(db: Session, row: PaperSessionRow) -> None:
    """Submit an exam whose time (plus a short grace for a last autosave) has run out."""
    if row.mode != "exam" or row.status != "in_progress" or row.deadline_at is None:
        return
    deadline = as_utc(row.deadline_at)
    if utcnow() <= deadline + timedelta(seconds=EXAM_GRACE_SECONDS):
        return
    row.status, row.submitted_at, row.submit_reason = "submitted", deadline, "time_up"
    db.commit()
    logger.info("paper.session_submitted session=%s reason=time_up", row.id)


def _open_sessions(db: Session, paper_id: str, student_id: str, mode: str):
    return db.scalars(
        select(PaperSessionRow)
        .where(
            PaperSessionRow.paper_id == paper_id,
            PaperSessionRow.student_id == student_id,
            PaperSessionRow.mode == mode,
        )
        .order_by(PaperSessionRow.attempt.desc())
    ).first()


def start_session(
    db: Session, paper_id: str, body: StartPaperSessionRequest
) -> tuple[PaperSession, bool]:
    """Reopen the student's latest session in this mode, or start the next attempt.

    An unfinished attempt is resumed; a submitted one reopens for review unless
    `new_attempt` asks for the next attempt.

    Returns (session, created)."""
    student_id = body.student_id
    _check_user(db, student_id, "student", "student_id")
    paper = viewable(db, paper_id, None)
    if body.assignment_id is not None:
        from app.domains.papers import assignment_service  # noqa: PLC0415 (circular)

        return assignment_service.open_attempt(db, paper, body)
    latest = _open_sessions(db, paper.id, student_id, body.mode)
    if latest is not None:
        _expire(db, latest)
        if latest.status == "in_progress" or not body.new_attempt:
            return _session_contract(db, latest), False
    if body.mode == "exam" and not paper.duration_minutes:
        raise AppError(
            409,
            "conflict",
            "This paper has no time limit, so it can only be practised.",
            {"reason": "no_time_limit"},
        )
    now = utcnow()
    settings = body.settings if body.mode == "guided" and body.settings else PaperSessionSettings()
    row = PaperSessionRow(
        id=new_id("psn"),
        paper_id=paper.id,
        student_id=student_id,
        current_page=1,
        zoom=100,
        answers={},
        saved_pages=[],
        version=1,
        mode=body.mode,
        attempt=(latest.attempt + 1) if latest is not None else 1,
        status="in_progress",
        settings=settings.model_dump() if body.mode == "guided" else {},
        started_at=now,
        deadline_at=(
            now + timedelta(minutes=paper.duration_minutes) if body.mode == "exam" else None
        ),
    )
    db.add(row)
    try:
        db.commit()
    except IntegrityError:  # another tab started the same attempt at the same moment
        db.rollback()
        existing = _open_sessions(db, paper.id, student_id, body.mode)
        assert existing is not None
        return _session_contract(db, existing), False
    logger.info(
        "paper.session_started session=%s paper=%s mode=%s attempt=%d",
        row.id,
        paper.id,
        row.mode,
        row.attempt,
    )
    return _session_contract(db, row), True


def owned_session(db: Session, session_id: str, student_id: str) -> PaperSessionRow:
    row = db.get(PaperSessionRow, session_id)
    if row is None or row.student_id != student_id:
        raise not_found("Paper session", session_id)
    _expire(db, row)
    return row


def submitted_error(row: PaperSessionRow) -> AppError:
    message = (
        "Time is up: your exam was submitted with the answers saved by then."
        if row.submit_reason == "time_up"
        else "This attempt has been submitted, so it can't be changed. Start a new attempt "
        "to try again."
    )
    return AppError(
        409,
        "conflict",
        message,
        {"reason": "submitted", "submit_reason": row.submit_reason},
    )


def require_in_progress(row: PaperSessionRow) -> None:
    if row.status != "in_progress":
        raise submitted_error(row)


def submit_session(db: Session, session_id: str, student_id: str) -> PaperSession:
    """Hand the attempt in. Submitting again returns it unchanged."""
    row = owned_session(db, session_id, student_id)
    if row.status == "in_progress":
        now = utcnow()
        deadline = as_utc(row.deadline_at) if row.deadline_at else None
        if deadline is not None and now >= deadline:  # the page's clock ran out first
            row.submitted_at, row.submit_reason = deadline, "time_up"
        else:
            row.submitted_at, row.submit_reason = now, "student"
        row.status = "submitted"
        row.version += 1
        db.commit()
        logger.info("paper.session_submitted session=%s reason=%s", row.id, row.submit_reason)
    return _session_contract(db, row)


def update_settings(db: Session, session_id: str, body: UpdatePaperSessionSettings) -> PaperSession:
    row = owned_session(db, session_id, body.student_id)
    if row.mode != "guided":
        raise AppError(
            409,
            "conflict",
            "An exam has no hints or checking until it is submitted.",
            {"reason": "exam_mode"},
        )
    require_in_progress(row)
    from app.domains.papers import assignment_service  # noqa: PLC0415 (circular)

    if assignment_service.for_session(db, row.id) is not None:
        raise AppError(
            409,
            "conflict",
            "Your teacher chose the hints and checking for this assignment.",
            {"reason": "assigned"},
        )
    row.settings = body.settings.model_dump()
    db.commit()
    return _session_contract(db, row)


def get_session(db: Session, session_id: str, student_id: str) -> PaperSession:
    return _session_contract(db, owned_session(db, session_id, student_id))


def _stale(row: PaperSessionRow | None) -> AppError:
    return AppError(
        409,
        "conflict",
        "Your answers were saved from another tab or device. Reload to see the latest.",
        {"reason": "stale_version", "current_version": row.version if row else None},
    )


def save_session(db: Session, session_id: str, body: SavePaperSessionRequest) -> PaperSession:
    row = owned_session(db, session_id, body.student_id)
    paper = viewable(db, row.paper_id, None)
    require_in_progress(row)
    if body.version != row.version:
        raise _stale(row)
    for field, page in (("current_page", body.current_page), ("save_page", body.save_page)):
        if page is not None and page > paper.page_count:
            raise reference_error(field, f"Page {page} is past the end ({paper.page_count}).")
    known = {q.id for q in _questions(db, paper.id)}
    answers = dict(row.answers or {})
    now = utcnow().isoformat()
    for answer in body.answers:
        if answer.paper_question_id not in known:
            raise reference_error(
                "answers", f"Question '{answer.paper_question_id}' is not on this paper."
            )
        if answer.text.strip():
            answers[answer.paper_question_id] = {"text": answer.text, "updated_at": now}
        else:
            answers.pop(answer.paper_question_id, None)
    saved_pages = set(row.saved_pages or [])
    if body.save_page is not None:
        saved_pages.add(body.save_page)

    # Compare-and-set on `version`, so two saves based on the same version can't both win.
    result = db.execute(
        update(PaperSessionRow)
        .where(PaperSessionRow.id == row.id, PaperSessionRow.version == body.version)
        .values(
            current_page=body.current_page,
            zoom=body.zoom,
            answers=answers,
            saved_pages=sorted(saved_pages),
            version=body.version + 1,
            updated_at=utcnow(),
        )
    )
    if result.rowcount != 1:
        db.rollback()
        raise _stale(db.get(PaperSessionRow, row.id, populate_existing=True))
    db.commit()
    db.refresh(row)
    logger.info(
        "paper.session_saved session=%s version=%d page=%d answers_changed=%d saved_page=%s",
        row.id,
        row.version,
        row.current_page,
        len(body.answers),
        body.save_page,
    )
    return _session_contract(db, row)

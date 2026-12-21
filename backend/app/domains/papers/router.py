"""Past-paper studio endpoints (E01, FYP-28). Owner: Khizer. Logic lives in `service.py`."""

from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, Path, Response, UploadFile
from fastapi.responses import FileResponse

from app.api.deps import AppSettings, DbSession
from app.contracts.common import (
    ErrorResponse,
    PaperId,
    PaperQuestionId,
    PaperSessionId,
    SnapshotId,
    StudentId,
    SubjectId,
    TeacherId,
    TopicId,
)
from app.contracts.papers import (
    InkSnapshot,
    InkSnapshotList,
    Paper,
    PaperAnalysis,
    PaperAnalysisList,
    PaperHint,
    PaperHintList,
    PaperHintPreferences,
    PaperInk,
    PaperList,
    PaperMarking,
    PaperPageInk,
    PaperSession,
    PublishPaperRequest,
    RequestPaperAnalysis,
    RequestPaperHint,
    RequestPaperMarking,
    SavePageInkRequest,
    SavePaperSessionRequest,
    StartPaperSessionRequest,
    SubmitInkSnapshotRequest,
    SubmitPaperSessionRequest,
    UpdatePaperHintPreferences,
    UpdatePaperSessionSettings,
)
from app.domains.papers import (
    analysis_service,
    hint_service,
    ink_service,
    marking_service,
    service,
)
from app.domains.papers.recognition import HandwritingRecognizer, build_recognizer

router = APIRouter(prefix="/papers", tags=["papers"])

FORBIDDEN = {
    403: {"model": ErrorResponse, "description": "Paper not published with permission (S08)."}
}


def get_handwriting_recognizer(settings: AppSettings) -> HandwritingRecognizer | None:
    """None when handwriting recognition is off. Overridden in tests (no remote calls in CI)."""
    return build_recognizer(settings)


Recognizer = Annotated[HandwritingRecognizer | None, Depends(get_handwriting_recognizer)]
CONFLICT = {409: {"model": ErrorResponse, "description": "Not possible in the current state."}}


@router.get("", response_model=PaperList, summary="[E01] List published papers")
def list_papers(
    db: DbSession,
    student_id: StudentId | None = None,
    subject_id: SubjectId | None = None,
    topic_id: TopicId | None = None,
) -> PaperList:
    """Only `published` papers. Pass `student_id` to include that student's saved progress."""
    return service.list_papers(db, student_id=student_id, subject_id=subject_id, topic_id=topic_id)


@router.post(
    "",
    response_model=Paper,
    status_code=201,
    summary="[E01] Upload a PDF paper with its question map (stored as a draft)",
)
def upload_paper(
    db: DbSession,
    settings: AppSettings,
    file: Annotated[UploadFile, File(description="The paper as a PDF.")],
    teacher_id: Annotated[TeacherId, Form()],
    metadata: Annotated[
        str, Form(description="JSON `PaperMetadataInput`: title, source, question map, ...")
    ],
) -> Paper:
    return service.create_paper(
        db,
        settings,
        source=file.file,
        filename=file.filename,
        content_type=file.content_type,
        declared_size=file.size,
        teacher_id=teacher_id,
        metadata=metadata,
    )


@router.get(
    "/{paper_id}",
    response_model=Paper,
    responses=FORBIDDEN,
    summary="[E01] A paper with its instructions and question map",
)
def get_paper(paper_id: PaperId, db: DbSession, teacher_id: TeacherId | None = None) -> Paper:
    """Students get published papers only. The uploading teacher can also open drafts."""
    return service.get_paper(db, paper_id, teacher_id)


@router.get(
    "/{paper_id}/file",
    response_class=FileResponse,
    responses={200: {"description": "The paper PDF."}, **FORBIDDEN, **CONFLICT},
    summary="[E01] The paper's PDF (pdf papers only)",
)
def get_paper_file(
    paper_id: PaperId, db: DbSession, settings: AppSettings, teacher_id: TeacherId | None = None
) -> FileResponse:
    stored = service.get_paper_file(db, settings, paper_id, teacher_id)
    return FileResponse(
        stored.path,
        media_type="application/pdf",
        filename=stored.filename,
        content_disposition_type="inline",
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store"},
    )


@router.post(
    "/{paper_id}/publish",
    response_model=Paper,
    responses=FORBIDDEN,
    summary="[E01] Publish a draft (refused unless the licensing gate passes)",
)
def publish_paper(paper_id: PaperId, body: PublishPaperRequest, db: DbSession) -> Paper:
    return service.publish_paper(db, paper_id, body.teacher_id)


@router.post(
    "/{paper_id}/sessions",
    response_model=PaperSession,
    responses={200: {"model": PaperSession, "description": "Resumed."}, **FORBIDDEN},
    status_code=201,
    summary="[E01] Start working on a paper, or resume the saved session",
)
def start_session(
    paper_id: PaperId, body: StartPaperSessionRequest, db: DbSession, response: Response
) -> PaperSession:
    """201 with a new session, or 200 with the student's existing one (same page, answers)."""
    session, created = service.start_session(db, paper_id, body)
    if not created:
        response.status_code = 200
    return session


@router.get(
    "/sessions/{session_id}",
    response_model=PaperSession,
    summary="[E01] A student's saved session",
)
def get_session(session_id: PaperSessionId, student_id: StudentId, db: DbSession) -> PaperSession:
    return service.get_session(db, session_id, student_id)


@router.put(
    "/sessions/{session_id}",
    response_model=PaperSession,
    responses={**FORBIDDEN, **CONFLICT},
    summary="[E01] Save page, zoom and changed answers (409 if another tab saved first)",
)
def save_session(
    session_id: PaperSessionId, body: SavePaperSessionRequest, db: DbSession
) -> PaperSession:
    return service.save_session(db, session_id, body)


@router.post(
    "/sessions/{session_id}/submit",
    response_model=PaperSession,
    summary="[E05] Hand the attempt in (no more edits; checks and review open up)",
)
def submit_session(
    session_id: PaperSessionId, body: SubmitPaperSessionRequest, db: DbSession
) -> PaperSession:
    return service.submit_session(db, session_id, body.student_id)


@router.put(
    "/sessions/{session_id}/settings",
    response_model=PaperSession,
    responses=CONFLICT,
    summary="[E05] Guided practice: turn hints and instant feedback on or off",
)
def update_session_settings(
    session_id: PaperSessionId, body: UpdatePaperSessionSettings, db: DbSession
) -> PaperSession:
    return service.update_settings(db, session_id, body)


# --- Annotation layer (E02) ---


@router.get(
    "/sessions/{session_id}/ink",
    response_model=PaperInk,
    summary="[E02] The student's marks on every page of the paper",
)
def get_ink(session_id: PaperSessionId, student_id: StudentId, db: DbSession) -> PaperInk:
    return ink_service.get_ink(db, session_id, student_id)


@router.put(
    "/sessions/{session_id}/ink/{page}",
    response_model=PaperPageInk,
    responses={**FORBIDDEN, **CONFLICT},
    summary="[E02] Replace one page's marks (409 if another tab saved first)",
)
def save_page_ink(
    session_id: PaperSessionId,
    page: Annotated[int, Path(ge=1, le=10_000)],
    body: SavePageInkRequest,
    db: DbSession,
) -> PaperPageInk:
    return ink_service.save_page(db, session_id, page, body)


@router.post(
    "/sessions/{session_id}/snapshots",
    response_model=InkSnapshot,
    status_code=201,
    responses={**FORBIDDEN, **CONFLICT},
    summary="[E02] Freeze a page's marks (and optional PNG) for interpretation",
)
def submit_snapshot(
    session_id: PaperSessionId,
    body: SubmitInkSnapshotRequest,
    db: DbSession,
    settings: AppSettings,
) -> InkSnapshot:
    return ink_service.submit_snapshot(db, settings, session_id, body)


@router.get(
    "/sessions/{session_id}/snapshots",
    response_model=InkSnapshotList,
    summary="[E02] Snapshots the student submitted, oldest first",
)
def list_snapshots(
    session_id: PaperSessionId, student_id: StudentId, db: DbSession
) -> InkSnapshotList:
    return ink_service.list_snapshots(db, session_id, student_id)


@router.get(
    "/snapshots/{snapshot_id}/image",
    response_class=FileResponse,
    responses={200: {"description": "The submitted PNG."}, **CONFLICT},
    summary="[E02] The page image submitted with a snapshot",
)
def snapshot_image(
    snapshot_id: SnapshotId, student_id: StudentId, db: DbSession, settings: AppSettings
) -> FileResponse:
    image = ink_service.snapshot_image(db, settings, snapshot_id, student_id)
    return FileResponse(
        image.path,
        media_type="image/png",
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store"},
    )


# --- Step-aware analysis (E03) ---


@router.post(
    "/sessions/{session_id}/analyses",
    response_model=PaperAnalysis,
    status_code=201,
    responses={
        **FORBIDDEN,
        **CONFLICT,
        503: {"model": ErrorResponse, "description": "The handwriting reader failed."},
    },
    summary="[E03] Check one question's typed or handwritten working step by step",
)
def request_analysis(
    session_id: PaperSessionId,
    body: RequestPaperAnalysis,
    db: DbSession,
    settings: AppSettings,
    recognizer: Recognizer,
) -> PaperAnalysis:
    return analysis_service.request_analysis(db, settings, recognizer, session_id, body)


@router.get(
    "/sessions/{session_id}/analyses",
    response_model=PaperAnalysisList,
    summary="[E03] Analyses of the session's working, oldest first",
)
def list_analyses(
    session_id: PaperSessionId,
    student_id: StudentId,
    db: DbSession,
    paper_question_id: PaperQuestionId | None = None,
) -> PaperAnalysisList:
    return analysis_service.list_analyses(db, session_id, student_id, paper_question_id)


# --- Progressive hints (E04) ---


@router.post(
    "/sessions/{session_id}/hints",
    response_model=PaperHint,
    status_code=201,
    responses={**FORBIDDEN, **CONFLICT},
    summary="[E04] Next hint on checked working (or the same level explained another way)",
)
def request_hint(session_id: PaperSessionId, body: RequestPaperHint, db: DbSession) -> PaperHint:
    return hint_service.request_hint(db, session_id, body)


@router.get(
    "/sessions/{session_id}/hints",
    response_model=PaperHintList,
    summary="[E04] Hints shown in the session, oldest first",
)
def list_hints(
    session_id: PaperSessionId,
    student_id: StudentId,
    db: DbSession,
    paper_question_id: PaperQuestionId | None = None,
) -> PaperHintList:
    return hint_service.list_hints(db, session_id, student_id, paper_question_id)


@router.get(
    "/sessions/{session_id}/hint-preferences",
    response_model=PaperHintPreferences,
    summary="[E04] Whether checkpoint hints are muted or snoozed",
)
def get_hint_preferences(
    session_id: PaperSessionId, student_id: StudentId, db: DbSession
) -> PaperHintPreferences:
    return hint_service.get_preferences(db, session_id, student_id)


@router.put(
    "/sessions/{session_id}/hint-preferences",
    response_model=PaperHintPreferences,
    summary="[E04] Mute, unmute or snooze checkpoint hints",
)
def update_hint_preferences(
    session_id: PaperSessionId, body: UpdatePaperHintPreferences, db: DbSession
) -> PaperHintPreferences:
    return hint_service.update_preferences(db, session_id, body)


# --- Marking and worked review (E06) ---


@router.post(
    "/sessions/{session_id}/marking",
    response_model=PaperMarking,
    status_code=201,
    responses={**FORBIDDEN, **CONFLICT},
    summary="[E06] Mark a submitted attempt step by step, with worked solutions",
)
def mark_session(
    session_id: PaperSessionId, body: RequestPaperMarking, db: DbSession
) -> PaperMarking:
    return marking_service.mark_session(db, session_id, body)


@router.get(
    "/sessions/{session_id}/marking",
    response_model=PaperMarking,
    summary="[E06] The latest marking of the attempt (404 before it is marked)",
)
def get_marking(session_id: PaperSessionId, student_id: StudentId, db: DbSession) -> PaperMarking:
    return marking_service.latest_marking(db, session_id, student_id)

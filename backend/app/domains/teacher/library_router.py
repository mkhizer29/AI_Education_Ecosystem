"""Teaching content library endpoints (T01, FYP-44; questions T02, FYP-45). Owner: Khizer.

Logic lives in `library_service.py`, `library_search.py` and `library_qa.py`.
"""

from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, File, Form, Path, Query, Request, UploadFile
from fastapi.responses import FileResponse

from app.api.deps import AppSettings, DbSession
from app.contracts.common import ClassId, DocumentId, ErrorResponse, TeacherId, TopicId
from app.contracts.library import (
    DocumentCategory,
    DocumentPassageList,
    LibraryAnswer,
    LibraryCategory,
    LibraryDocument,
    LibraryItemList,
    LibraryQuestionRequest,
    LibraryStatus,
    UpdateDocumentRequest,
)
from app.domains.teacher import library_qa, library_search, library_service
from app.domains.teacher.router import Providers

router = APIRouter(prefix="/teacher/library", tags=["library"])

CONFLICT = {409: {"model": ErrorResponse, "description": "Not possible in the current state."}}


@router.get(
    "/items",
    response_model=LibraryItemList,
    summary="[T01] List and search a teacher's recordings and documents",
)
def list_items(
    db: DbSession,
    teacher_id: TeacherId,
    q: Annotated[str | None, Query(max_length=200)] = None,
    class_id: ClassId | None = None,
    topic_id: TopicId | None = None,
    category: LibraryCategory | None = None,
    status: LibraryStatus | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> LibraryItemList:
    return library_search.list_items(
        db,
        teacher_id=teacher_id,
        q=q,
        class_id=class_id,
        topic_id=topic_id,
        category=category,
        status=status,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/items/{item_id}/file",
    response_class=FileResponse,
    responses={200: {"description": "The original file."}, **CONFLICT},
    summary="[T01] Open or download the original file of a recording or document",
)
def get_file(
    item_id: Annotated[str, Path(pattern=r"^(rec|doc)_[a-z0-9_]+$", max_length=80)],
    teacher_id: TeacherId,
    db: DbSession,
    settings: AppSettings,
) -> FileResponse:
    stored = library_service.get_file(db, settings, item_id, teacher_id)
    return FileResponse(
        stored.path,
        media_type=stored.content_type,
        filename=stored.filename,
        content_disposition_type="inline" if stored.inline else "attachment",
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store"},
    )


@router.post(
    "/documents",
    response_model=LibraryDocument,
    status_code=201,
    summary="[T01] Upload a document (multipart/form-data)",
)
def upload_document(
    db: DbSession,
    settings: AppSettings,
    background: BackgroundTasks,
    request: Request,
    file: Annotated[UploadFile, File(description="PDF, PowerPoint, Word, text or Markdown.")],
    teacher_id: Annotated[TeacherId, Form()],
    title: Annotated[str, Form(min_length=1, max_length=300)],
    class_id: Annotated[ClassId | None, Form()] = None,
    topic_id: Annotated[TopicId | None, Form()] = None,
    category: Annotated[DocumentCategory | None, Form()] = None,
) -> LibraryDocument:
    """Stored with status `processing`; its text is read after the response (poll the document).

    Leave `category` or `topic_id` out to have them detected from the content.
    """
    document = library_service.create_document(
        db,
        settings,
        source=file.file,
        filename=file.filename,
        content_type=file.content_type,
        declared_size=file.size,
        teacher_id=teacher_id,
        class_id=class_id,
        title=title,
        topic_id=topic_id,
        category=category,
    )
    background.add_task(
        library_service.run_processing,
        request.app.state.session_factory,
        settings,
        document.document_id,
    )
    return document


@router.get(
    "/documents/{document_id}",
    response_model=LibraryDocument,
    summary="[T01] Document details and processing status",
)
def get_document(document_id: DocumentId, teacher_id: TeacherId, db: DbSession) -> LibraryDocument:
    return library_service.get_document(db, document_id, teacher_id)


@router.patch(
    "/documents/{document_id}",
    response_model=LibraryDocument,
    summary="[T01] Change a document's title, category, class or topic",
)
def update_document(
    document_id: DocumentId, body: UpdateDocumentRequest, db: DbSession
) -> LibraryDocument:
    return library_service.update_document(db, document_id, body)


@router.post(
    "/documents/{document_id}/process",
    response_model=LibraryDocument,
    status_code=202,
    responses=CONFLICT,
    summary="[T01] Retry reading a document that failed",
)
def process_document(
    document_id: DocumentId,
    teacher_id: TeacherId,
    db: DbSession,
    settings: AppSettings,
    background: BackgroundTasks,
    request: Request,
) -> LibraryDocument:
    document = library_service.start_processing(db, settings, document_id, teacher_id)
    background.add_task(
        library_service.run_processing,
        request.app.state.session_factory,
        settings,
        document_id,
    )
    return document


@router.get(
    "/documents/{document_id}/passages",
    response_model=DocumentPassageList,
    responses=CONFLICT,
    summary="[T01] Extracted text with page, slide or section numbers",
)
def get_passages(
    document_id: DocumentId, teacher_id: TeacherId, db: DbSession
) -> DocumentPassageList:
    return library_service.get_passages(db, document_id, teacher_id)


@router.post(
    "/questions",
    response_model=LibraryAnswer,
    responses={
        **CONFLICT,
        503: {"model": ErrorResponse, "description": "AI not configured, busy or unavailable."},
    },
    summary="[T02] Ask across recordings and documents (answers cite times and pages)",
)
def ask_library(body: LibraryQuestionRequest, db: DbSession, providers: Providers) -> LibraryAnswer:
    return library_qa.answer_question(db, providers, body)

"""Teacher virtual TA endpoints — PLACEHOLDERS (HTTP 501). Owner: Khizer (P07–P10).

Store uploads under `settings.resolved_file_storage_dir` and keep only the relative path in
`RecordingRow.storage_path`. Transcription/LLM work should call `require_speech_to_text` /
`require_llm` first so missing keys give 503 `ai_not_configured`.
"""

from typing import Annotated

from fastapi import APIRouter, File, Form, UploadFile

from app.api.deps import PLACEHOLDER_RESPONSES, AppSettings, DbSession
from app.contracts.common import ClassId, RecordingId, TeacherId, TopicId
from app.contracts.teacher import (
    LessonSummary,
    Recording,
    RecordingList,
    TeacherAnswer,
    TeacherQuestionRequest,
    TeachingFeedback,
    Transcript,
)
from app.core.errors import not_implemented

router = APIRouter(prefix="/teacher", tags=["teacher"], responses=PLACEHOLDER_RESPONSES)


@router.post(
    "/recordings",
    response_model=Recording,
    status_code=201,
    summary="[P07] Upload a lesson recording (multipart/form-data)",
)
def upload_recording(
    db: DbSession,
    settings: AppSettings,
    file: Annotated[UploadFile, File(description="Short audio/video lesson file.")],
    teacher_id: Annotated[TeacherId, Form()],
    class_id: Annotated[ClassId, Form()],
    title: Annotated[str, Form(min_length=1, max_length=300)],
    topic_id: Annotated[TopicId | None, Form()] = None,
) -> Recording:
    raise not_implemented("P07")


@router.get("/recordings", response_model=RecordingList, summary="[P07] List recordings")
def list_recordings(
    db: DbSession, teacher_id: TeacherId | None = None, class_id: ClassId | None = None
) -> RecordingList:
    raise not_implemented("P07")


@router.get(
    "/recordings/{recording_id}", response_model=Recording, summary="[P07] Recording and status"
)
def get_recording(recording_id: RecordingId, db: DbSession) -> Recording:
    raise not_implemented("P07")


@router.post(
    "/recordings/{recording_id}/process",
    response_model=Recording,
    status_code=202,
    summary="[P08] Start (or retry) transcription and summarisation",
)
def process_recording(recording_id: RecordingId, db: DbSession, settings: AppSettings) -> Recording:
    raise not_implemented("P08")


@router.get(
    "/recordings/{recording_id}/transcript",
    response_model=Transcript,
    summary="[P08] Timestamped transcript",
)
def get_transcript(recording_id: RecordingId, db: DbSession) -> Transcript:
    raise not_implemented("P08")


@router.get(
    "/recordings/{recording_id}/summary",
    response_model=LessonSummary,
    summary="[P08] Lesson summary and topics covered",
)
def get_summary(recording_id: RecordingId, db: DbSession) -> LessonSummary:
    raise not_implemented("P08")


@router.post(
    "/recordings/{recording_id}/questions",
    response_model=TeacherAnswer,
    summary="[P09] Ask the virtual TA about this recording (grounded in the transcript)",
)
def ask_question(
    recording_id: RecordingId, body: TeacherQuestionRequest, db: DbSession, settings: AppSettings
) -> TeacherAnswer:
    raise not_implemented("P09")


@router.get(
    "/recordings/{recording_id}/feedback",
    response_model=TeachingFeedback,
    summary="[P10] Evidence-linked teaching observations and suggestions",
)
def get_feedback(
    recording_id: RecordingId, db: DbSession, settings: AppSettings
) -> TeachingFeedback:
    raise not_implemented("P10")

"""Teacher virtual TA endpoints. Owner: Khizer (P07–P10).

- P07 recording upload/list/get: implemented (see `recording_service.py`).
- P08 processing, transcript, summary: implemented (see `processing_service.py`), plus
  bilingual transcript views (original / English + Roman Urdu / English only), see
  `transcript_view_service.py`.
- P09 Virtual TA Q&A: implemented (see `qa_service.py`, `retrieval_service.py`).
- P10 teaching feedback: implemented (see `feedback_service.py`). GET reads stored feedback only;
  POST .../feedback/generate is the explicit, once-per-recording AI action.

Stored files are opened with `recording_service.recording_file_path(settings, row)`.
Transcription/LLM work should call `require_speech_to_text` / `require_llm` first so missing keys
give 503 `ai_not_configured`.
"""

from typing import Annotated, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Request, Response, UploadFile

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
    TranscriptView,
    TranscriptViewMode,
)
from app.domains.teacher import (
    feedback_service,
    processing_service,
    qa_service,
    recording_service,
    transcript_view_service,
)
from app.domains.teacher.providers import ProcessingProviders

router = APIRouter(prefix="/teacher", tags=["teacher"], responses=PLACEHOLDER_RESPONSES)


def get_processing_providers(settings: AppSettings) -> ProcessingProviders:
    """Overridable in tests (app.dependency_overrides) so CI never calls a paid/remote API."""
    return ProcessingProviders(settings)


Providers = Annotated[ProcessingProviders, Depends(get_processing_providers)]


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
    # Stores the file under a server-generated name and records it with status `uploaded`.
    # Supported: MP3, WAV, M4A, MP4, WebM, up to MAX_UPLOAD_MB. File problems return 422 (413 when
    # too large) with details.errors[].loc == ["body", "file"]. Processing is P08 (`.../process`).
    # (Comments, not a docstring, so the published OpenAPI contract stays unchanged.)
    return recording_service.create_recording(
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
    )


@router.get("/recordings", response_model=RecordingList, summary="[P07] List recordings")
def list_recordings(
    db: DbSession, teacher_id: TeacherId | None = None, class_id: ClassId | None = None
) -> RecordingList:
    # Newest first. Optional filters by teacher and/or class; empty list when none match.
    return recording_service.list_recordings(db, teacher_id=teacher_id, class_id=class_id)


@router.get(
    "/recordings/{recording_id}", response_model=Recording, summary="[P07] Recording and status"
)
def get_recording(recording_id: RecordingId, db: DbSession) -> Recording:
    return recording_service.get_recording(db, recording_id)


@router.post(
    "/recordings/{recording_id}/process",
    response_model=Recording,
    status_code=202,
    summary="[P08] Start (or retry) transcription and summarisation",
)
def process_recording(
    recording_id: RecordingId,
    db: DbSession,
    settings: AppSettings,
    providers: Providers,
    background: BackgroundTasks,
    request: Request,
) -> Recording:
    # 202 with the claimed status; the work runs after the response (in-process, not durable).
    # 409 if already processing/ready or the file is missing; 503 if AI/FFmpeg is unavailable.
    recording, reuse_transcript = processing_service.start_processing(
        db, settings, providers, recording_id
    )
    background.add_task(
        processing_service.run_processing,
        request.app.state.session_factory,
        settings,
        providers,
        recording_id,
        reuse_transcript,
    )
    return recording


@router.get(
    "/recordings/{recording_id}/transcript",
    response_model=Transcript,
    summary="[P08] Timestamped transcript",
)
def get_transcript(recording_id: RecordingId, db: DbSession) -> Transcript:
    # Stored output only (never re-transcribed here). 409 until transcription has finished.
    return processing_service.get_transcript(db, recording_id)


@router.get(
    "/recordings/{recording_id}/transcript/views/{mode}",
    response_model=TranscriptView,
    summary="[P08] Transcript in a display mode: original, mixed (English + Roman Urdu) or english",
)
def get_transcript_view(
    recording_id: RecordingId, mode: TranscriptViewMode, db: DbSession
) -> TranscriptView:
    # Stored data only; never calls a provider. 'mixed'/'english' report not_generated until
    # generated. Segment IDs/timestamps are always the original ones.
    return transcript_view_service.get_view(db, recording_id, mode)


@router.post(
    "/recordings/{recording_id}/transcript/views/{mode}",
    response_model=TranscriptView,
    status_code=202,
    responses={200: {"model": TranscriptView, "description": "Already generated (cached)."}},
    summary="[P08] Generate a transcript display mode once (cached afterwards)",
)
def generate_transcript_view(
    recording_id: RecordingId,
    mode: Literal["mixed", "english"],
    db: DbSession,
    providers: Providers,
    background: BackgroundTasks,
    request: Request,
    response: Response,
) -> TranscriptView:
    # 202 + status generating (background job), or 200 with the cached view (no provider call).
    view, started = transcript_view_service.start_generation(db, providers, recording_id, mode)
    if started:
        background.add_task(
            transcript_view_service.run_generation,
            request.app.state.session_factory,
            providers,
            recording_id,
            mode,
        )
    else:
        response.status_code = 200
    return view


@router.get(
    "/recordings/{recording_id}/summary",
    response_model=LessonSummary,
    summary="[P08] Lesson summary and topics covered",
)
def get_summary(recording_id: RecordingId, db: DbSession) -> LessonSummary:
    # Stored output only (never regenerated here). 409 until the recording is ready.
    return processing_service.get_summary(db, recording_id)


@router.post(
    "/recordings/{recording_id}/questions",
    response_model=TeacherAnswer,
    summary="[P09] Ask the virtual TA about this recording (grounded in the transcript)",
)
def ask_question(
    recording_id: RecordingId, body: TeacherQuestionRequest, db: DbSession, providers: Providers
) -> TeacherAnswer:
    # Grounded in the stored P08 transcript/summary only (see qa_service.py). 404 unknown/not
    # owned, 409 not ready, 422 invalid, 503 AI not configured / rate-limited / unavailable.
    return qa_service.answer_question(db, providers, recording_id, body)


@router.get(
    "/recordings/{recording_id}/feedback",
    response_model=TeachingFeedback,
    summary="[P10] Evidence-linked teaching observations and suggestions",
)
def get_feedback(
    recording_id: RecordingId, db: DbSession, settings: AppSettings
) -> TeachingFeedback:
    # Stored feedback only; never calls the AI. 409 details.reason: not_ready,
    # feedback_not_generated or feedback_generating. No teacher score is ever included.
    return feedback_service.get_feedback(db, recording_id)


@router.post(
    "/recordings/{recording_id}/feedback/generate",
    response_model=TeachingFeedback,
    summary="[P10] Generate teaching feedback once (returns the stored feedback if it exists)",
)
def generate_feedback(
    recording_id: RecordingId, db: DbSession, providers: Providers
) -> TeachingFeedback:
    # Explicit teacher action. Runs in the request (usually one LLM call) and saves the result in
    # recordings.feedback; later calls return it without any AI call. 404 unknown recording,
    # 409 not ready / no transcript / already generating, 503 AI not configured / rate-limited /
    # invalid AI output (nothing is saved on failure).
    return feedback_service.generate_feedback(db, providers, recording_id)

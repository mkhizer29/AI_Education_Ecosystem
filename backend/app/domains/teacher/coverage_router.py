"""Lesson plan and coverage endpoints (T03, FYP-46). Owner: Khizer. Logic: `coverage_service.py`."""

from fastapi import APIRouter, BackgroundTasks, Request, Response

from app.api.deps import DbSession
from app.contracts.common import ErrorResponse, RecordingId, TeacherId
from app.contracts.coverage import LessonCoverage, RecordingLessonPlan, UpdateLessonPlanRequest
from app.domains.teacher import coverage_service
from app.domains.teacher.router import Providers

router = APIRouter(prefix="/teacher/recordings/{recording_id}", tags=["coverage"])


@router.get(
    "/plan",
    response_model=RecordingLessonPlan,
    summary="[T03] Planned objectives of a lesson (saved, else those of its topic)",
)
def get_plan(
    recording_id: RecordingId, teacher_id: TeacherId, db: DbSession
) -> RecordingLessonPlan:
    return coverage_service.get_plan(db, recording_id, teacher_id)


@router.put(
    "/plan", response_model=RecordingLessonPlan, summary="[T03] Save the planned objectives"
)
def update_plan(
    recording_id: RecordingId, body: UpdateLessonPlanRequest, db: DbSession
) -> RecordingLessonPlan:
    return coverage_service.update_plan(db, recording_id, body)


@router.get(
    "/coverage",
    response_model=LessonCoverage,
    summary="[T03] Stored comparison of the plan with the lesson (never calls the AI)",
)
def get_coverage(recording_id: RecordingId, teacher_id: TeacherId, db: DbSession) -> LessonCoverage:
    return coverage_service.get_coverage(db, recording_id, teacher_id)


@router.post(
    "/coverage/generate",
    response_model=LessonCoverage,
    status_code=202,
    responses={
        200: {"model": LessonCoverage, "description": "Already up to date (no AI call)."},
        409: {"model": ErrorResponse, "description": "Not processed, or already running."},
        503: {"model": ErrorResponse, "description": "AI provider is not configured."},
    },
    summary="[T03] Compare the plan with the lesson (background; poll the coverage)",
)
def generate_coverage(
    recording_id: RecordingId,
    teacher_id: TeacherId,
    db: DbSession,
    providers: Providers,
    background: BackgroundTasks,
    request: Request,
    response: Response,
) -> LessonCoverage:
    coverage, started = coverage_service.start_generation(db, providers, recording_id, teacher_id)
    if started:
        background.add_task(
            coverage_service.run_generation,
            request.app.state.session_factory,
            providers,
            recording_id,
        )
    else:
        response.status_code = 200
    return coverage

"""Registers every domain router under /api/v1."""

from fastapi import APIRouter

from app.api import health
from app.api.deps import COMMON_ERROR_RESPONSES
from app.domains.dev import router as dev
from app.domains.instructor import router as instructor
from app.domains.learning import curriculum_router, practice_router, progress_router
from app.domains.ops import router as ops
from app.domains.papers import assignment_router
from app.domains.papers import router as papers
from app.domains.speech import router as speech
from app.domains.teacher import coverage_router, library_router
from app.domains.teacher import router as teacher
from app.domains.tutor import router as tutor

API_PREFIX = "/api/v1"


def build_api_router(include_dev: bool) -> APIRouter:
    api = APIRouter(prefix=API_PREFIX, responses=COMMON_ERROR_RESPONSES)
    api.include_router(health.router)
    api.include_router(curriculum_router.router)
    api.include_router(instructor.router)
    api.include_router(practice_router.router)
    api.include_router(progress_router.router)
    api.include_router(teacher.router)
    api.include_router(library_router.router)
    api.include_router(coverage_router.router)
    api.include_router(tutor.router)
    api.include_router(papers.router)
    api.include_router(assignment_router.router)
    api.include_router(ops.router)
    api.include_router(speech.router)
    if include_dev:
        api.include_router(dev.router)
    return api

"""Practice engine endpoints. Owner: Kabeer (P13 step checking, P14 hints, P15 attempts).

Aiman's practice workspace (P05) calls these. Logic lives in `practice_service`.
"""

from fastapi import APIRouter

from app.api.deps import PLACEHOLDER_RESPONSES, DbSession
from app.contracts.common import AttemptId
from app.contracts.practice import (
    Attempt,
    Hint,
    HintRequest,
    SaveAnnotationsRequest,
    StartAttemptRequest,
    StepCheckResult,
    SubmitStepRequest,
)
from app.domains.learning import practice_service as service

router = APIRouter(prefix="/practice", tags=["practice"], responses=PLACEHOLDER_RESPONSES)


@router.post(
    "/attempts", response_model=Attempt, status_code=201, summary="[P15] Start a practice attempt"
)
def start_attempt(body: StartAttemptRequest, db: DbSession) -> Attempt:
    return service.start_attempt(db, body)


@router.get("/attempts/{attempt_id}", response_model=Attempt, summary="[P15] Get an attempt")
def get_attempt(attempt_id: AttemptId, db: DbSession) -> Attempt:
    return service.get_attempt(db, attempt_id)


@router.post(
    "/attempts/{attempt_id}/steps",
    response_model=StepCheckResult,
    summary="[P13] Submit and check one typed step",
)
def submit_step(attempt_id: AttemptId, body: SubmitStepRequest, db: DbSession) -> StepCheckResult:
    return service.submit_step(db, attempt_id, body)


@router.post(
    "/attempts/{attempt_id}/hints",
    response_model=Hint,
    summary="[P14] Request the next progressive hint",
)
def request_hint(attempt_id: AttemptId, body: HintRequest, db: DbSession) -> Hint:
    return service.request_hint(db, attempt_id, body)


@router.put(
    "/attempts/{attempt_id}/annotations",
    response_model=Attempt,
    summary="[P15] Replace the attempt's saved annotations",
)
def save_annotations(attempt_id: AttemptId, body: SaveAnnotationsRequest, db: DbSession) -> Attempt:
    return service.save_annotations(db, attempt_id, body)


@router.post(
    "/attempts/{attempt_id}/complete",
    response_model=Attempt,
    summary="[P15] Mark an attempt completed",
)
def complete_attempt(attempt_id: AttemptId, db: DbSession) -> Attempt:
    return service.complete_attempt(db, attempt_id)

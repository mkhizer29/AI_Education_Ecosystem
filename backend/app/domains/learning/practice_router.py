"""Practice engine endpoints — PLACEHOLDERS (HTTP 501). Owner: Aiman (P13, P14, P15).

Contracts are final for the prototype; replace each `raise not_implemented(...)` with the
real implementation. Kabeer's practice workspace (P05) calls these.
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
from app.core.errors import not_implemented

router = APIRouter(prefix="/practice", tags=["practice"], responses=PLACEHOLDER_RESPONSES)


@router.post(
    "/attempts", response_model=Attempt, status_code=201, summary="[P15] Start a practice attempt"
)
def start_attempt(body: StartAttemptRequest, db: DbSession) -> Attempt:
    raise not_implemented("P15")


@router.get("/attempts/{attempt_id}", response_model=Attempt, summary="[P15] Get an attempt")
def get_attempt(attempt_id: AttemptId, db: DbSession) -> Attempt:
    raise not_implemented("P15")


@router.post(
    "/attempts/{attempt_id}/steps",
    response_model=StepCheckResult,
    summary="[P13] Submit and check one typed step",
)
def submit_step(attempt_id: AttemptId, body: SubmitStepRequest, db: DbSession) -> StepCheckResult:
    raise not_implemented("P13")


@router.post(
    "/attempts/{attempt_id}/hints",
    response_model=Hint,
    summary="[P14] Request the next progressive hint",
)
def request_hint(attempt_id: AttemptId, body: HintRequest, db: DbSession) -> Hint:
    raise not_implemented("P14")


@router.put(
    "/attempts/{attempt_id}/annotations",
    response_model=Attempt,
    summary="[P15] Replace the attempt's saved annotations",
)
def save_annotations(attempt_id: AttemptId, body: SaveAnnotationsRequest, db: DbSession) -> Attempt:
    raise not_implemented("P15")


@router.post(
    "/attempts/{attempt_id}/complete",
    response_model=Attempt,
    summary="[P15] Mark an attempt completed",
)
def complete_attempt(attempt_id: AttemptId, db: DbSession) -> Attempt:
    raise not_implemented("P15")

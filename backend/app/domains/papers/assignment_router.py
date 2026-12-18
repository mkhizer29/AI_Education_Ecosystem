"""Teacher-linked paper assignments and remediation (E07, FYP-34).

A separate prefix so these routes don't collide with `/papers/{paper_id}`.
"""

from typing import Annotated

from fastapi import APIRouter, Query

from app.api.deps import DbSession
from app.contracts.common import ClassId, PaperAssignmentId, StudentId, TeacherId
from app.contracts.learning import RevisionAssignment
from app.contracts.papers import (
    CreatePaperAssignmentRequest,
    CreatePaperRemediationRequest,
    PaperAssignment,
    PaperAssignmentList,
    PaperAssignmentReview,
)
from app.domains.papers import assignment_service

router = APIRouter(prefix="/paper-assignments", tags=["papers"])


@router.post(
    "",
    response_model=PaperAssignmentList,
    status_code=201,
    summary="[E07] Assign a paper, or some of its questions, to students in your class",
)
def create_assignments(body: CreatePaperAssignmentRequest, db: DbSession) -> PaperAssignmentList:
    return assignment_service.create_assignments(db, body)


@router.get(
    "",
    response_model=PaperAssignmentList,
    summary="[E07] List paper assignments (filter by teacher, student or class)",
)
def list_assignments(
    db: DbSession,
    teacher_id: TeacherId | None = None,
    student_id: StudentId | None = None,
    class_id: ClassId | None = None,
) -> PaperAssignmentList:
    return assignment_service.list_assignments(
        db, teacher_id=teacher_id, student_id=student_id, class_id=class_id
    )


@router.get(
    "/{assignment_id}",
    response_model=PaperAssignment,
    summary="[E07] One assignment, for its teacher or its student",
)
def get_assignment(
    assignment_id: PaperAssignmentId,
    db: DbSession,
    teacher_id: TeacherId | None = None,
    student_id: StudentId | None = None,
) -> PaperAssignment:
    return assignment_service.get_assignment(
        db, assignment_id, teacher_id=teacher_id, student_id=student_id
    )


@router.get(
    "/{assignment_id}/review",
    response_model=PaperAssignmentReview,
    summary="[E07] The teacher's view: answers, step checks, hints, marks and weaknesses",
)
def review(
    assignment_id: PaperAssignmentId,
    teacher_id: Annotated[TeacherId, Query()],
    db: DbSession,
) -> PaperAssignmentReview:
    return assignment_service.review(db, assignment_id, teacher_id)


@router.post(
    "/{assignment_id}/remediation",
    response_model=RevisionAssignment,
    status_code=201,
    summary="[E07] Set targeted revision practice (a P15 revision assignment) from the review",
)
def create_remediation(
    assignment_id: PaperAssignmentId, body: CreatePaperRemediationRequest, db: DbSession
) -> RevisionAssignment:
    return assignment_service.create_remediation(db, assignment_id, body)

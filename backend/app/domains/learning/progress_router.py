"""Shared learning-intelligence endpoints — PLACEHOLDERS (HTTP 501). Owner: Kabeer (P15).

Consumed by Khizer's teacher dashboard (P06, P10) and the student assignment entry point.
"""

from fastapi import APIRouter

from app.api.deps import PLACEHOLDER_RESPONSES, DbSession
from app.contracts.common import AssignmentId, ClassId, StudentId, TeacherId, TopicId
from app.contracts.learning import (
    ClassRoster,
    ClassTopicInsights,
    CreateRevisionAssignmentRequest,
    RevisionAssignment,
    RevisionAssignmentList,
    StudentAttemptHistory,
    StudentTopicEvidence,
    UpdateAssignmentStatusRequest,
)
from app.core.errors import not_implemented

router = APIRouter(tags=["learning"], responses=PLACEHOLDER_RESPONSES)


@router.get(
    "/students/{student_id}/attempts",
    response_model=StudentAttemptHistory,
    summary="[P15] A student's attempt history",
)
def get_student_attempts(
    student_id: StudentId, db: DbSession, topic_id: TopicId | None = None
) -> StudentAttemptHistory:
    raise not_implemented("P15")


@router.get(
    "/students/{student_id}/topics/{topic_id}/evidence",
    response_model=StudentTopicEvidence,
    summary="[P15] Mistake/misconception evidence for one student and topic",
)
def get_student_topic_evidence(
    student_id: StudentId, topic_id: TopicId, db: DbSession
) -> StudentTopicEvidence:
    raise not_implemented("P15")


@router.get("/classes/{class_id}", response_model=ClassRoster, summary="[P15] Class roster")
def get_class(class_id: ClassId, db: DbSession) -> ClassRoster:
    raise not_implemented("P15")


@router.get(
    "/classes/{class_id}/topics/{topic_id}/insights",
    response_model=ClassTopicInsights,
    summary="[P15] Class-level mistakes by misconception",
)
def get_class_topic_insights(
    class_id: ClassId, topic_id: TopicId, db: DbSession
) -> ClassTopicInsights:
    raise not_implemented("P15")


@router.post(
    "/assignments",
    response_model=RevisionAssignmentList,
    status_code=201,
    summary="[P15] Create revision assignments (one per student)",
)
def create_assignments(
    body: CreateRevisionAssignmentRequest, db: DbSession
) -> RevisionAssignmentList:
    raise not_implemented("P15")


@router.get(
    "/assignments",
    response_model=RevisionAssignmentList,
    summary="[P15] List assignments (filter by student, teacher or class)",
)
def list_assignments(
    db: DbSession,
    student_id: StudentId | None = None,
    teacher_id: TeacherId | None = None,
    class_id: ClassId | None = None,
) -> RevisionAssignmentList:
    raise not_implemented("P15")


@router.patch(
    "/assignments/{assignment_id}",
    response_model=RevisionAssignment,
    summary="[P15] Update assignment status",
)
def update_assignment(
    assignment_id: AssignmentId, body: UpdateAssignmentStatusRequest, db: DbSession
) -> RevisionAssignment:
    raise not_implemented("P15")

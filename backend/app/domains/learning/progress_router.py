"""Shared learning-intelligence endpoints. Owner: Kabeer (P15). Logic lives in `progress_service`.

Consumed by Khizer's teacher dashboard (P06, P10) and the student assignment entry point.
"""

from fastapi import APIRouter

from app.api.deps import PLACEHOLDER_RESPONSES, DbSession
from app.contracts.common import AssignmentId, ClassId, StudentId, TeacherId, TopicId
from app.contracts.learning import (
    ClassRoster,
    ClassTopicInsights,
    CreateRevisionAssignmentRequest,
    DiagnosticPlan,
    RevisionAssignment,
    RevisionAssignmentList,
    StudentAttemptHistory,
    StudentTopicEvidence,
    StudentTopicMastery,
    UpdateAssignmentStatusRequest,
)
from app.domains.learning import mastery_service
from app.domains.learning import progress_service as service

router = APIRouter(tags=["learning"], responses=PLACEHOLDER_RESPONSES)


@router.get(
    "/students/{student_id}/attempts",
    response_model=StudentAttemptHistory,
    summary="[P15] A student's attempt history",
)
def get_student_attempts(
    student_id: StudentId, db: DbSession, topic_id: TopicId | None = None
) -> StudentAttemptHistory:
    return service.get_student_attempts(db, student_id, topic_id)


@router.get(
    "/students/{student_id}/topics/{topic_id}/evidence",
    response_model=StudentTopicEvidence,
    summary="[P15] Mistake/misconception evidence for one student and topic",
)
def get_student_topic_evidence(
    student_id: StudentId, topic_id: TopicId, db: DbSession
) -> StudentTopicEvidence:
    return service.get_student_topic_evidence(db, student_id, topic_id)


@router.get(
    "/students/{student_id}/topics/{topic_id}/mastery",
    response_model=StudentTopicMastery,
    summary="[A04] Concept mastery (BKT) for a topic and its prerequisites, with provenance",
)
def get_student_topic_mastery(
    student_id: StudentId, topic_id: TopicId, db: DbSession
) -> StudentTopicMastery:
    return mastery_service.get_topic_mastery(db, student_id, topic_id)


@router.get(
    "/students/{student_id}/topics/{topic_id}/diagnostic",
    response_model=DiagnosticPlan,
    summary="[A04] Questions that establish a concept-level baseline (prerequisites first)",
)
def get_student_topic_diagnostic(
    student_id: StudentId, topic_id: TopicId, db: DbSession
) -> DiagnosticPlan:
    return mastery_service.get_diagnostic(db, student_id, topic_id)


@router.get("/classes/{class_id}", response_model=ClassRoster, summary="[P15] Class roster")
def get_class(class_id: ClassId, db: DbSession) -> ClassRoster:
    return service.get_class(db, class_id)


@router.get(
    "/classes/{class_id}/topics/{topic_id}/insights",
    response_model=ClassTopicInsights,
    summary="[P15] Class-level mistakes by misconception",
)
def get_class_topic_insights(
    class_id: ClassId, topic_id: TopicId, db: DbSession
) -> ClassTopicInsights:
    return service.get_class_topic_insights(db, class_id, topic_id)


@router.post(
    "/assignments",
    response_model=RevisionAssignmentList,
    status_code=201,
    summary="[P15] Create revision assignments (one per student)",
)
def create_assignments(
    body: CreateRevisionAssignmentRequest, db: DbSession
) -> RevisionAssignmentList:
    return service.create_assignments(db, body)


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
    return service.list_assignments(db, student_id, teacher_id, class_id)


@router.patch(
    "/assignments/{assignment_id}",
    response_model=RevisionAssignment,
    summary="[P15] Update assignment status",
)
def update_assignment(
    assignment_id: AssignmentId, body: UpdateAssignmentStatusRequest, db: DbSession
) -> RevisionAssignment:
    return service.update_assignment(db, assignment_id, body)

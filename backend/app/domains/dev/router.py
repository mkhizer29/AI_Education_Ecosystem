"""Seeded demo identities, used by the prototype role switcher until real auth (S01)."""

from fastapi import APIRouter
from sqlalchemy import select

from app.api.deps import DbSession
from app.contracts.common import UserSummary
from app.contracts.learning import ClassRoster, DemoIdentities
from app.db.models import ClassRow, EnrollmentRow, UserRow

router = APIRouter(prefix="/dev", tags=["dev"])


def _user(u: UserRow) -> UserSummary:
    return UserSummary(user_id=u.id, role=u.role, display_name=u.display_name)


@router.get(
    "/identities",
    response_model=DemoIdentities,
    summary="Seeded teachers, students and classes (development only)",
)
def get_identities(db: DbSession) -> DemoIdentities:
    users = {u.id: u for u in db.scalars(select(UserRow).order_by(UserRow.id))}
    classes = []
    for c in db.scalars(select(ClassRow).order_by(ClassRow.id)):
        student_ids = db.scalars(
            select(EnrollmentRow.student_id)
            .where(EnrollmentRow.class_id == c.id)
            .order_by(EnrollmentRow.student_id)
        )
        classes.append(
            ClassRoster(
                class_id=c.id,
                teacher_id=c.teacher_id,
                name=c.name,
                students=[_user(users[sid]) for sid in student_ids],
            )
        )
    return DemoIdentities(
        teachers=[_user(u) for u in users.values() if u.role == "teacher"],
        students=[_user(u) for u in users.values() if u.role == "student"],
        classes=classes,
    )

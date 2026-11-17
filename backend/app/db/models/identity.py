"""Students, teachers, classes and enrollment (teacher–student linkage)."""

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, utcnow


class UserRow(Base):
    """One table for both roles. `id` is `stu_...` for students and `tch_...` for teachers."""

    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    role: Mapped[str] = mapped_column(String(16), index=True)  # "student" | "teacher"
    display_name: Mapped[str] = mapped_column(String(200))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ClassRow(Base):
    __tablename__ = "classes"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    teacher_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))


class EnrollmentRow(Base):
    __tablename__ = "enrollments"

    class_id: Mapped[str] = mapped_column(ForeignKey("classes.id"), primary_key=True)
    student_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)

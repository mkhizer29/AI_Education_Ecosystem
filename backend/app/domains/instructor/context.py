"""Validates a `LessonContext` and gathers the curriculum material the instructor teaches from.

Curriculum is read through Kabeer's read-only `curriculum_service`, so the instructor uses the
same seeded topic, lesson and question data as every other module. Only the student-safe
`Question` is ever loaded here — never its reference answer.
"""

from dataclasses import dataclass

from sqlalchemy.orm import Session

from app.contracts.curriculum import Lesson, Misconception, Question, TopicDetail
from app.contracts.instructor import LessonContext
from app.core.errors import AppError, not_found
from app.db.models import (
    LessonRow,
    MisconceptionRow,
    QuestionRow,
    RevisionAssignmentRow,
    TopicRow,
    UserRow,
)
from app.domains.learning import curriculum_service


@dataclass(frozen=True)
class LessonMaterial:
    topic: TopicDetail
    lesson: Lesson | None
    question: Question | None
    focus_misconception: Misconception | None


def _mismatch(field: str, message: str) -> AppError:
    """422 in the same shape as request-validation errors, for cross-field ID checks."""
    return AppError(
        422,
        "validation_error",
        "Request validation failed.",
        {"errors": [{"loc": ["body", "context", field], "msg": message, "type": "value_error"}]},
    )


def require_student(db: Session, student_id: str) -> None:
    user = db.get(UserRow, student_id)
    if user is None or user.role != "student":
        raise not_found("Student", student_id)


def validate_context(db: Session, student_id: str, context: LessonContext) -> None:
    """Every ID must exist and belong to the selected topic (and student, for assignments)."""
    topic_id = context.topic_id
    if db.get(TopicRow, topic_id) is None:
        raise not_found("Topic", topic_id)

    if context.lesson_id is not None:
        lesson = db.get(LessonRow, context.lesson_id)
        if lesson is None:
            raise not_found("Lesson", context.lesson_id)
        if lesson.topic_id != topic_id:
            raise _mismatch(
                "lesson_id", f"Lesson '{lesson.id}' does not belong to topic '{topic_id}'."
            )

    if context.question_id is not None:
        question = db.get(QuestionRow, context.question_id)
        if question is None:
            raise not_found("Question", context.question_id)
        if question.topic_id != topic_id:
            raise _mismatch(
                "question_id", f"Question '{question.id}' does not belong to topic '{topic_id}'."
            )

    if context.focus_misconception_id is not None:
        misconception = db.get(MisconceptionRow, context.focus_misconception_id)
        if misconception is None:
            raise not_found("Misconception", context.focus_misconception_id)
        if misconception.topic_id != topic_id:
            raise _mismatch(
                "focus_misconception_id",
                f"Misconception '{misconception.id}' does not belong to topic '{topic_id}'.",
            )

    if context.assignment_id is not None:
        assignment = db.get(RevisionAssignmentRow, context.assignment_id)
        if assignment is None:
            raise not_found("Assignment", context.assignment_id)
        if assignment.student_id != student_id or assignment.topic_id != topic_id:
            raise _mismatch(
                "assignment_id",
                f"Assignment '{assignment.id}' is not for this student and topic.",
            )


def load_material(db: Session, context: LessonContext) -> LessonMaterial:
    topic = curriculum_service.get_topic(db, context.topic_id)
    lesson = curriculum_service.get_lesson(db, context.lesson_id) if context.lesson_id else None
    question = (
        curriculum_service.get_question(db, context.question_id) if context.question_id else None
    )
    focus = next(
        (m for m in topic.misconceptions if m.misconception_id == context.focus_misconception_id),
        None,
    )
    return LessonMaterial(topic=topic, lesson=lesson, question=question, focus_misconception=focus)

"""Saved lessons and the student's revision notebook (FYP-27).

Every adaptive lesson is saved as it happens (messages, board actions, engine state). These
read models let the same student find their lessons again, resume one at the exact step, and
read a notebook for it: the board's revision notes, a summary with the mistakes they fixed, the
full transcript and their own notes. Another student's lesson is never returned (404).
"""

from typing import Literal

from pydantic import Field

from app.contracts.common import ContractModel, LessonId, SessionId, StudentId, TopicId, UtcDateTime
from app.contracts.tutor import LessonPlan

MAX_MY_NOTES_CHARS = 5000


class SavedLessonProgress(ContractModel):
    parts_done: int = Field(ge=0)
    parts_total: int = Field(ge=0)
    percent: int = Field(ge=0, le=100)


class SavedLesson(ContractModel):
    session_id: SessionId
    topic_id: TopicId
    topic_name: str
    lesson_id: LessonId | None = None
    title: str
    status: Literal["in_progress", "completed"]
    progress: SavedLessonProgress
    resume_at: str = Field(description="Where the lesson carries on, in words.")
    has_my_notes: bool = False
    started_at: UtcDateTime
    last_active_at: UtcDateTime


class SavedLessonList(ContractModel):
    student_id: StudentId
    lessons: list[SavedLesson] = Field(description="Most recently active first.")


class NoteSection(ContractModel):
    """A heading from the board and its bullet points (or, for worked maths, its lines)."""

    heading: str
    points: list[str]


class LessonCorrection(ContractModel):
    part: str
    question: str
    your_answer: str
    verdict: Literal["incorrect", "partially_correct"]
    feedback: str
    misconception: str | None = None
    solution: str | None = Field(
        default=None, description="The model answer; null while the question is still open."
    )


class LessonReviewSummary(ContractModel):
    mastered: list[str]
    to_revisit: list[str]
    questions_answered: int = Field(ge=0)
    correct_answers: int = Field(ge=0)
    corrections: list[LessonCorrection]


class TranscriptLine(ContractModel):
    role: Literal["student", "instructor"]
    text: str
    input_mode: str | None = None
    at: UtcDateTime


class LessonReview(ContractModel):
    session_id: SessionId
    student_id: StudentId
    topic_id: TopicId
    topic_name: str
    lesson_id: LessonId | None = None
    title: str
    status: Literal["in_progress", "completed"]
    started_at: UtcDateTime
    last_active_at: UtcDateTime
    plan: LessonPlan | None = None
    notes: list[NoteSection]
    summary: LessonReviewSummary
    transcript: list[TranscriptLine]
    my_notes: str = ""
    my_notes_updated_at: UtcDateTime | None = None


class SaveMyNotesRequest(ContractModel):
    student_id: StudentId
    text: str = Field(max_length=MAX_MY_NOTES_CHARS)


class MyNotes(ContractModel):
    session_id: SessionId
    text: str
    updated_at: UtcDateTime

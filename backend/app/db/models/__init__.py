"""ORM models, split by domain to limit merge conflicts. Import every module here."""

from app.db.models.assignments import RevisionAssignmentRow
from app.db.models.curriculum import (
    BoardRow,
    ConceptRow,
    LearningObjectiveRow,
    LessonRow,
    MisconceptionRow,
    QualificationRow,
    QuestionRow,
    SubjectRow,
    TopicRow,
)
from app.db.models.identity import ClassRow, EnrollmentRow, UserRow
from app.db.models.instructor import LessonMessageRow, LessonSessionRow
from app.db.models.practice import AttemptRow, AttemptStepRow, HintRow
from app.db.models.teacher import RecordingRow, TranscriptSegmentRow

__all__ = [
    "AttemptRow",
    "AttemptStepRow",
    "BoardRow",
    "ClassRow",
    "ConceptRow",
    "EnrollmentRow",
    "HintRow",
    "LearningObjectiveRow",
    "LessonMessageRow",
    "LessonRow",
    "LessonSessionRow",
    "MisconceptionRow",
    "QualificationRow",
    "QuestionRow",
    "RecordingRow",
    "RevisionAssignmentRow",
    "SubjectRow",
    "TopicRow",
    "TranscriptSegmentRow",
    "UserRow",
]

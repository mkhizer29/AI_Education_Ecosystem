"""ORM models, split by domain to limit merge conflicts. Import every module here."""

from app.db.models.adaptive import InstructionalDecisionRow
from app.db.models.assignments import RevisionAssignmentRow
from app.db.models.curriculum import (
    BoardRow,
    ConceptPrerequisiteRow,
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
from app.db.models.practice import AttemptRow, AttemptStepRow, HintRow, StepDiagnosisRow
from app.db.models.teacher import (
    RecordingRow,
    TranscriptSegmentQualityRow,
    TranscriptSegmentRow,
    TranscriptViewRow,
    TranscriptViewSegmentRow,
)

__all__ = [
    "AttemptRow",
    "AttemptStepRow",
    "BoardRow",
    "ClassRow",
    "ConceptPrerequisiteRow",
    "ConceptRow",
    "EnrollmentRow",
    "HintRow",
    "InstructionalDecisionRow",
    "LearningObjectiveRow",
    "LessonMessageRow",
    "LessonRow",
    "LessonSessionRow",
    "MisconceptionRow",
    "QualificationRow",
    "QuestionRow",
    "RecordingRow",
    "TranscriptSegmentQualityRow",
    "TranscriptViewRow",
    "TranscriptViewSegmentRow",
    "RevisionAssignmentRow",
    "StepDiagnosisRow",
    "SubjectRow",
    "TopicRow",
    "TranscriptSegmentRow",
    "UserRow",
]

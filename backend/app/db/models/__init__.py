"""ORM models, split by domain to limit merge conflicts. Import every module here."""

from app.db.models.assignments import RevisionAssignmentRow
from app.db.models.coverage import LessonCoverageRow, LessonPlanRow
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
from app.db.models.instructor import LessonMessageRow, LessonSessionRow, StudentLessonNoteRow
from app.db.models.library import LibraryDocumentRow, LibraryPassageRow
from app.db.models.ops import AiCallRow
from app.db.models.papers import (
    PaperAnalysisRow,
    PaperAssignmentRow,
    PaperHintPrefsRow,
    PaperHintRow,
    PaperInkPageRow,
    PaperInkSnapshotRow,
    PaperMarkingRow,
    PaperQuestionRow,
    PaperRow,
    PaperSessionRow,
)
from app.db.models.practice import AttemptRow, AttemptStepRow, HintRow
from app.db.models.teacher import (
    RecordingRow,
    TranscriptSegmentQualityRow,
    TranscriptSegmentRow,
    TranscriptViewRow,
    TranscriptViewSegmentRow,
)
from app.db.models.tutor import (
    TutorLearningEventRow,
    TutorLearningProfileRow,
    TutorMessageTurnRow,
    TutorSessionStateRow,
)

__all__ = [
    "AiCallRow",
    "AttemptRow",
    "AttemptStepRow",
    "BoardRow",
    "ClassRow",
    "ConceptRow",
    "EnrollmentRow",
    "HintRow",
    "LearningObjectiveRow",
    "LessonCoverageRow",
    "LessonMessageRow",
    "LessonPlanRow",
    "StudentLessonNoteRow",
    "LessonRow",
    "LessonSessionRow",
    "LibraryDocumentRow",
    "LibraryPassageRow",
    "MisconceptionRow",
    "PaperAnalysisRow",
    "PaperAssignmentRow",
    "PaperHintPrefsRow",
    "PaperHintRow",
    "PaperInkPageRow",
    "PaperInkSnapshotRow",
    "PaperMarkingRow",
    "PaperQuestionRow",
    "PaperRow",
    "PaperSessionRow",
    "QualificationRow",
    "QuestionRow",
    "RecordingRow",
    "TranscriptSegmentQualityRow",
    "TranscriptViewRow",
    "TranscriptViewSegmentRow",
    "RevisionAssignmentRow",
    "SubjectRow",
    "TopicRow",
    "TranscriptSegmentRow",
    "TutorLearningEventRow",
    "TutorLearningProfileRow",
    "TutorMessageTurnRow",
    "TutorSessionStateRow",
    "UserRow",
]

"""ORM models, split by domain to limit merge conflicts. Import every module here."""

from app.db.models.adaptive import InstructionalDecisionRow
from app.db.models.assignments import RevisionAssignmentRow
from app.db.models.coverage import LessonCoverageRow, LessonPlanRow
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
from app.db.models.practice import AttemptRow, AttemptStepRow, HintRow, StepDiagnosisRow
from app.db.models.teacher import (
    RecordingRow,
    TranscriptSegmentQualityRow,
    TranscriptSegmentRow,
    TranscriptViewRow,
    TranscriptViewSegmentRow,
)
from app.db.models.tutor import (
    StudentActionRow,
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
    "ConceptPrerequisiteRow",
    "ConceptRow",
    "EnrollmentRow",
    "HintRow",
    "InstructionalDecisionRow",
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
    "StepDiagnosisRow",
    "SubjectRow",
    "TopicRow",
    "TranscriptSegmentRow",
    "TutorLearningEventRow",
    "TutorLearningProfileRow",
    "StudentActionRow",
    "TutorMessageTurnRow",
    "TutorSessionStateRow",
    "UserRow",
]

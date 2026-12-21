/**
 * Friendly names for the generated contract types. Import from here, not schema.d.ts.
 * Add an alias when you start using a new contract; never redefine a contract by hand.
 */
import type { components } from "./schema";

type Schemas = components["schemas"];

// Common
export type ErrorResponse = Schemas["ErrorResponse"];
export type ErrorCode = Schemas["ErrorBody"]["code"];
export type HealthResponse = Schemas["HealthResponse"];
export type UserSummary = Schemas["UserSummary"];
export type DemoIdentities = Schemas["DemoIdentities"];

// Curriculum
export type CurriculumCatalog = Schemas["CurriculumCatalog"];
export type TopicSummary = Schemas["TopicSummary"];
export type TopicDetail = Schemas["TopicDetail"];
export type LearningObjective = Schemas["LearningObjective"];
export type Concept = Schemas["Concept"];
export type Misconception = Schemas["Misconception"];
export type Lesson = Schemas["Lesson"];
export type Question = Schemas["Question"];
export type QuestionList = Schemas["QuestionList"];

// Student instructor (Aiman)
export type LessonContext = Schemas["LessonContext"];
export type LessonSession = Schemas["LessonSession"];
export type ChatMessage = Schemas["ChatMessage"];
export type StartLessonSessionRequest = Schemas["StartLessonSessionRequest"];
export type StudentMessageRequest = Schemas["StudentMessageRequest"];
export type StudentMessageResponse = Schemas["StudentMessageResponse"];
export type WhiteboardAction = NonNullable<ChatMessage["whiteboard_actions"]>[number];

// --- Adaptive tutor (docs/adaptive-tutor.md) ---
export type TutorTurn = Schemas["TutorTurn"];
export type TutorEvent = TutorTurn["events"][number];
export type TutorQuestion = Schemas["TutorQuestion"];
export type TutorSessionState = Schemas["TutorSessionState"];
export type LessonPlan = Schemas["LessonPlan"];
export type LessonPlanStep = Schemas["LessonPlanStep"];
export type BoardReference = Schemas["BoardReference"];
export type StudentAction = Schemas["StudentAction"];
export type SavedLesson = Schemas["SavedLesson"];
export type SavedLessonList = Schemas["SavedLessonList"];
export type LessonReview = Schemas["LessonReview"];
export type NoteSection = Schemas["NoteSection"];
export type LessonCorrection = Schemas["LessonCorrection"];
export type MyNotes = Schemas["MyNotes"];
export type TutorPreferences = Schemas["TutorPreferences"];
export type TutorCatalog = Schemas["TutorCatalog"];
export type QuestionInteraction = Schemas["QuestionInteraction"];
export type SpeechCatalog = Schemas["SpeechCatalog"];
export type StudentLearningMemory = Schemas["StudentLearningMemory"];
export type ClassLearningSignals = Schemas["ClassLearningSignals"];

// Practice engine (Kabeer implements, Aiman consumes)
export type Attempt = Schemas["Attempt"];
export type AttemptStep = Schemas["AttemptStep"];
export type StartAttemptRequest = Schemas["StartAttemptRequest"];
export type SubmitStepRequest = Schemas["SubmitStepRequest"];
export type StepCheckResult = Schemas["StepCheckResult"];
export type StepVerdict = StepCheckResult["verdict"];
export type HintRequest = Schemas["HintRequest"];
export type Hint = Schemas["Hint"];
export type Annotation = Schemas["Annotation"];

// Teacher virtual TA (Khizer)
export type Recording = Schemas["Recording"];
export type RecordingStatus = Recording["status"];
export type RecordingList = Schemas["RecordingList"];
export type Transcript = Schemas["Transcript"];
export type TranscriptSegment = Schemas["TranscriptSegment"];
export type TranscriptView = Schemas["TranscriptView"];
export type TranscriptViewMode = TranscriptView["mode"];
export type TranscriptViewSegment = Schemas["TranscriptViewSegment"];
export type EvidenceRef = Schemas["EvidenceRef"];
export type LessonSummary = Schemas["LessonSummary"];
export type TeacherQuestionRequest = Schemas["TeacherQuestionRequest"];
export type TeacherAnswer = Schemas["TeacherAnswer"];
export type TeachingFeedback = Schemas["TeachingFeedback"];
export type TeachingObservation = Schemas["TeachingObservation"];

// Teaching content library (Khizer, T01)
export type LibraryDocument = Schemas["LibraryDocument"];
export type DocumentCategory = LibraryDocument["category"];
export type LabelSource = LibraryDocument["category_source"];
export type LocatorType = LibraryDocument["locator_type"];
export type DocumentPassage = Schemas["DocumentPassage"];
export type DocumentPassageList = Schemas["DocumentPassageList"];
export type UpdateDocumentRequest = Schemas["UpdateDocumentRequest"];
export type LibraryItem = Schemas["LibraryItem"];
export type LibraryCategory = LibraryItem["category"];
export type LibraryStatus = LibraryItem["status"];
export type LibraryMatch = Schemas["LibraryMatch"];
export type LibraryQuestionRequest = Schemas["LibraryQuestionRequest"];
export type LibraryAnswer = Schemas["LibraryAnswer"];
export type LibrarySource = Schemas["LibrarySource"];

// Lesson plans and coverage (Khizer, T03)
export type RecordingLessonPlan = Schemas["RecordingLessonPlan"];
export type UpdateLessonPlanRequest = Schemas["UpdateLessonPlanRequest"];
export type PlanObjectiveInput = Schemas["PlanObjectiveInput"];
export type LessonCoverage = Schemas["LessonCoverage"];
export type LessonCoverageReport = Schemas["LessonCoverageReport"];
export type LessonEvent = Schemas["LessonEvent"];
export type ObjectiveCoverage = Schemas["ObjectiveCoverage"];
export type ObjectiveStatus = ObjectiveCoverage["status"];
export type TranscriptLimit = LessonCoverageReport["transcript"]["limits"][number];

// Operations (Khizer, S07)
export type OpsStatus = Schemas["OpsStatus"];
export type AiUsage = Schemas["AiUsage"];

// Shared learning intelligence (Kabeer)
export type StudentAttemptHistory = Schemas["StudentAttemptHistory"];
export type StudentTopicEvidence = Schemas["StudentTopicEvidence"];
export type ClassRoster = Schemas["ClassRoster"];
export type ClassTopicInsights = Schemas["ClassTopicInsights"];
export type AssignmentTarget = Schemas["AssignmentTarget"];
export type CreateRevisionAssignmentRequest = Schemas["CreateRevisionAssignmentRequest"];
export type RevisionAssignment = Schemas["RevisionAssignment"];
export type RevisionAssignmentList = Schemas["RevisionAssignmentList"];

// Past-paper studio (E01, Khizer)
export type Paper = Schemas["Paper"];
export type PaperSummary = Schemas["PaperSummary"];
export type PaperList = Schemas["PaperList"];
export type PaperQuestion = Schemas["PaperQuestion"];
export type PaperSource = Schemas["PaperSource"];
export type PaperProgress = Schemas["PaperProgress"];
export type PaperSession = Schemas["PaperSession"];
export type PaperAnswer = Schemas["PaperAnswer"];
export type SavePaperSessionRequest = Schemas["SavePaperSessionRequest"];
export type PaperMark = Schemas["PaperMark"];
export type PaperPageInk = Schemas["PaperPageInk"];
export type PaperInk = Schemas["PaperInk"];
export type InkSnapshot = Schemas["InkSnapshot"];
export type PaperAnalysis = Schemas["PaperAnalysis"];
export type AnalysedStep = Schemas["AnalysedStep"];
export type RecognizedLine = Schemas["RecognizedLine"];
export type ConfirmedLine = Schemas["ConfirmedLine"];
export type PaperHint = Schemas["PaperHint"];
export type PaperHintPreferences = Schemas["PaperHintPreferences"];
export type PaperMarking = Schemas["PaperMarking"];
export type QuestionMarking = Schemas["QuestionMarking"];
export type MarkPoint = Schemas["MarkPoint"];
export type PaperAssignment = Schemas["PaperAssignment"];
export type PaperAssignmentReview = Schemas["PaperAssignmentReview"];
export type CreatePaperAssignmentRequest = Schemas["CreatePaperAssignmentRequest"];

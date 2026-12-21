"""Adaptive tutor contracts: personalities, structured tutor events, tutor state, learning memory
and the teacher-facing learning signals.

Owner: Aiman (student instructor). Consumers: the student classroom (events, state, preferences),
Khizer's teacher views (learning signals) and Kabeer's P15 evidence (misconceptions, mastery).

Design notes
* The tutor is driven by a deterministic teaching engine (lesson plan, answer checking with SymPy,
  misconception diagnosis, knowledge tracing). The LLM only phrases what the engine decided.
* Every adaptive instructor message carries a `TutorTurn` with an ordered list of `TutorEvent`s
  (a timeline). Board events reference `whiteboard_actions` of the same message by `action_id`,
  so the existing board model keeps working and a player can reveal items in time with speech.
* Every adaptive turn ends with an `await_input` event: the tutor always waits for the student.
"""

from typing import Annotated, Any, Literal

from pydantic import Field

from app.contracts.common import (
    ClassId,
    ConceptId,
    Confidence,
    ContractModel,
    MessageId,
    MisconceptionId,
    ObjectiveId,
    SessionId,
    StudentId,
    TopicId,
    UserSummary,
    UtcDateTime,
    WhiteboardActionId,
    _prefixed_id,
)

TutorEventId = _prefixed_id("ev", "ev_001")
TutorQuestionId = _prefixed_id("tq", "tq_5b7e2a9c1d3f4e60")
TutorUnitId = _prefixed_id("unit", "unit_sle_elimination_add")

TutorMode = Literal["adaptive", "chat"]
"""adaptive = the teaching engine leads (default); chat = the original free-form P02 chat."""

PersonalityId = Literal[
    "supportive_friend", "playful_savage", "juicy_gossip", "professional_teacher", "exam_focused"
]
TeachingStyle = Literal["step_by_step", "visual", "analogy", "socratic", "exam_technique"]
PacePreference = Literal["auto", "slower", "faster"]
PaceLabel = Literal["needs_more_time", "steady", "quick", "unknown"]
TutorPhase = Literal["teaching", "awaiting_answer", "completed"]
AnswerFormat = Literal["equation", "values", "number", "choice", "free_text"]
AssessmentVerdict = Literal["correct", "partially_correct", "incorrect", "unclear"]
StudentIntent = Literal[
    "answer",
    "dont_know",
    "ask_hint",
    "ask_alternative",
    "ask_question",
    "ready",
    "slow_down",
    "speed_up",
    "greeting",
    "another_example",
    "wait",
    "skip",
    "other",
]
TutorMove = Literal[
    "introduce",
    "teach",
    "praise_advance",
    "praise_practice",
    "targeted_feedback",
    "hint",
    "reteach",
    "worked_step",
    "answer_question",
    "clarify",
    "complete",
    "example",
    "pause",
    "skip",
    "resume",
]
Tone = Literal["neutral", "encouraging", "celebrating", "playful", "serious", "curious"]
Gesture = Literal[
    "idle", "wave", "explain", "write", "point", "think", "celebrate", "encourage", "listen"
]
"""Avatar body-language hint for the beat. Renderers may map or ignore unknown values."""
LessonStage = Literal["explore", "worked_example", "try_it", "feedback", "recap"]
LessonState = Literal[
    "INTRO",
    "EXPLAIN",
    "DEMONSTRATE",
    "ASK",
    "WAIT_FOR_ANSWER",
    "EVALUATE",
    "REMEDIATE_OR_ADVANCE",
    "RECAP",
]
"""Explicit lesson state machine. A turn passes through `lesson_states` and stops at
`lesson_state` (normally WAIT_FOR_ANSWER, or RECAP at the end). Only a student message or a
deliberate skip moves the lesson out of WAIT_FOR_ANSWER."""
"""Where a teaching turn sits in the explore -> worked example -> try it sequence."""


# --- Preferences and personalities ------------------------------------------------------------
class TutorPreferences(ContractModel):
    """How the tutor teaches. Independent of the avatar the student picks."""

    personality: PersonalityId = Field(default_factory=lambda: "supportive_friend")
    teaching_style: TeachingStyle | None = Field(
        default=None, description="Preferred explanation style; null lets the tutor adapt."
    )
    custom_instructions: str | None = Field(
        default=None,
        max_length=500,
        description="Student's own wishes (e.g. 'use cricket examples'). Safety rules still apply.",
    )
    intensity: int = Field(
        default_factory=lambda: 2, ge=1, le=3, description="How strongly the personality shows."
    )
    pace: PacePreference = Field(default_factory=lambda: "auto")
    mild_language: bool = Field(
        default_factory=lambda: False,
        description="18+ opt-in, off by default (school-safe). Lets playful personalities use "
        "occasional mild swearing ('damn', 'hell', 'crap') aimed at the situation or the mistake, "
        "never at the student. Strong profanity, slurs and put-downs stay blocked.",
    )


class UpdateTutorPreferencesRequest(ContractModel):
    """Partial update: only the fields sent are changed. Send `null` to clear an optional field."""

    student_id: StudentId
    personality: PersonalityId | None = None
    teaching_style: TeachingStyle | None = None
    custom_instructions: str | None = Field(default=None, max_length=500)
    intensity: int | None = Field(default=None, ge=1, le=3)
    pace: PacePreference | None = None
    mild_language: bool | None = None


class VoiceHints(ContractModel):
    """Suggested text-to-speech settings (browser `speechSynthesis` rate/pitch scale)."""

    rate: float = Field(ge=0.5, le=2.0)
    pitch: float = Field(ge=0.0, le=2.0)


class PersonalityProfile(ContractModel):
    personality_id: PersonalityId
    name: str
    tagline: str
    description: str
    sample_line: str
    voice: VoiceHints


class TeachingStyleProfile(ContractModel):
    teaching_style: TeachingStyle
    name: str
    description: str


class TutorCatalog(ContractModel):
    personalities: list[PersonalityProfile]
    teaching_styles: list[TeachingStyleProfile]
    default_preferences: TutorPreferences


# --- Questions and assessment ------------------------------------------------------------------
class InteractionTarget(ContractModel):
    """One clickable part of a `label_diagram` question."""

    value: str = Field(max_length=40, description="Text to send as the answer, e.g. 'A'.")
    part_id: str = Field(max_length=16, description="Part of `visual.parts` to click (neutral id).")


class QuestionInteraction(ContractModel):
    """How the classroom should let the student answer. Presentation only: the answer is still
    sent as the message text and marked by the engine. Nothing here reveals the answer."""

    kind: Literal[
        "choice",
        "true_false",
        "number",
        "equation",
        "values",
        "short_text",
        "label_diagram",
        "graph_point",
    ]
    unit: str | None = Field(default=None, max_length=20, description="Unit shown beside a number.")
    allow_working: bool = Field(
        default=False, description="Offer lines for working above the final answer."
    )
    visual: dict[str, Any] | None = Field(
        default=None,
        description="label_diagram: a `draw_figure` action whose parts are lettered, not named. "
        "graph_point: a `plot_function` action without the answer point.",
    )
    targets: list[InteractionTarget] = Field(default_factory=list, max_length=6)


class TutorQuestion(ContractModel):
    """A question the tutor asked and is waiting on. The answer key never leaves the server."""

    question_id: TutorQuestionId
    unit_id: TutorUnitId
    concept_id: ConceptId | None = None
    prompt: str = Field(description="Chat wording, with inline $LaTeX$.")
    prompt_speech: str = Field(description="Plain spoken wording.")
    answer_format: AnswerFormat
    variables: list[str] = Field(default_factory=list, description="Unknowns the answer uses.")
    choices: list[str] = Field(default_factory=list, description="Only for answer_format=choice.")
    answer_example: str | None = Field(
        default=None, description="Shape of a valid answer, e.g. 'x = ..., y = ...' (no values)."
    )
    difficulty: Literal["easy", "medium", "hard"]
    attempt: int = Field(ge=1, description="1 on first asking; increases after each retry.")
    asked_at: UtcDateTime
    interaction: QuestionInteraction | None = Field(
        default=None, description="Answer widget for the classroom; null = derive it from format."
    )


class TutorMisconception(ContractModel):
    misconception_id: MisconceptionId
    label: str
    confidence: Confidence


class TutorAssessment(ContractModel):
    """How the engine read the student's message that triggered this turn."""

    intent: StudentIntent
    question_id: TutorQuestionId | None = None
    verdict: AssessmentVerdict | None = None
    misconception: TutorMisconception | None = None
    diagnosis: str | None = Field(
        default=None, description="Short machine-readable reason, e.g. 'sign_error', 'swapped'."
    )
    correct_parts: list[str] = Field(default_factory=list)
    missing_parts: list[str] = Field(default_factory=list)
    method: Literal["symbolic", "rule", "llm", "none"] = "none"
    response_seconds: float | None = Field(default=None, ge=0)


# --- Structured tutor events (discriminated by `type`) -----------------------------------------
class SpeakEvent(ContractModel):
    """One spoken beat. Board events that follow it (until the next `speak`) belong to the same
    beat: write them while this line is being said."""

    type: Literal["speak"] = "speak"
    event_id: TutorEventId
    beat: int = Field(ge=0, description="Beat number within the turn (0-based).")
    text: str = Field(description="Chat wording, with inline $LaTeX$.")
    speech_text: str = Field(description="Plain words for text-to-speech.")
    tone: Tone = "neutral"
    gesture: Gesture = "explain"
    pause_after_ms: int = Field(
        default=0, ge=0, le=2000, description="Dramatic or thinking pause before the next beat."
    )


class WriteBoardEvent(ContractModel):
    """Reveal a `write_math` / `write_text` whiteboard action of this message."""

    type: Literal["write_board"] = "write_board"
    event_id: TutorEventId
    beat: int = Field(ge=0)
    action_id: WhiteboardActionId
    gesture: Gesture = "write"


class HighlightEvent(ContractModel):
    type: Literal["highlight"] = "highlight"
    event_id: TutorEventId
    beat: int = Field(ge=0)
    action_id: WhiteboardActionId
    gesture: Gesture = "point"


class PlotGraphEvent(ContractModel):
    type: Literal["plot_graph"] = "plot_graph"
    event_id: TutorEventId
    beat: int = Field(ge=0)
    action_id: WhiteboardActionId
    gesture: Gesture = "point"


class DrawDiagramEvent(ContractModel):
    type: Literal["draw_diagram"] = "draw_diagram"
    event_id: TutorEventId
    beat: int = Field(ge=0)
    action_id: WhiteboardActionId
    gesture: Gesture = "write"


class ClearBoardEvent(ContractModel):
    type: Literal["clear_board"] = "clear_board"
    event_id: TutorEventId
    beat: int = Field(ge=0)
    action_id: WhiteboardActionId
    gesture: Gesture = "idle"


class FeedbackEvent(ContractModel):
    type: Literal["feedback"] = "feedback"
    event_id: TutorEventId
    verdict: AssessmentVerdict
    misconception: TutorMisconception | None = None


class HintEvent(ContractModel):
    type: Literal["give_hint"] = "give_hint"
    event_id: TutorEventId
    level: int = Field(ge=1, le=3, description="1 nudge, 2 guided, 3 explicit next step.")
    text: str
    speech_text: str


class AskQuestionEvent(ContractModel):
    type: Literal["ask_question"] = "ask_question"
    event_id: TutorEventId
    question: TutorQuestion


class AwaitInputEvent(ContractModel):
    """Always the last event of an adaptive turn: stop talking and wait for the student."""

    type: Literal["await_input"] = "await_input"
    event_id: TutorEventId
    question_id: TutorQuestionId | None = None
    accepts: list[Literal["text", "voice"]] = Field(default_factory=lambda: ["text", "voice"])
    placeholder: str | None = None
    suggestions: list[str] = Field(
        default_factory=list, description="Quick replies, e.g. 'Give me a hint'."
    )


TutorEvent = Annotated[
    SpeakEvent
    | WriteBoardEvent
    | HighlightEvent
    | PlotGraphEvent
    | DrawDiagramEvent
    | ClearBoardEvent
    | FeedbackEvent
    | HintEvent
    | AskQuestionEvent
    | AwaitInputEvent,
    Field(discriminator="type"),
]


class Interruption(ContractModel):
    """Where the student cut the tutor off: the instructor message being played and the beat
    being said (0-based `SpeakEvent.beat`)."""

    message_id: MessageId
    beat: int = Field(ge=0, le=200)


class TutorTurn(ContractModel):
    """Attached to every instructor message of an adaptive session (`ChatMessage.tutor`)."""

    move: TutorMove
    phase: TutorPhase
    stage: LessonStage
    lesson_state: LessonState = Field(
        default_factory=lambda: "WAIT_FOR_ANSWER",
        description="Where the lesson stops after this turn.",
    )
    lesson_states: list[LessonState] = Field(
        default_factory=list, description="States this turn passed through, in order."
    )
    unit_id: TutorUnitId | None = None
    unit_title: str | None = None
    concept_id: ConceptId | None = None
    unit_index: int = Field(ge=0)
    unit_count: int = Field(ge=0)
    mastery: Confidence = Field(description="Estimated mastery of the current unit (0-1).")
    strategy: TeachingStyle
    personality: PersonalityId
    rendered_by: Literal["llm", "offline"] = Field(
        description="llm = phrased by the configured model; offline = built-in wording (no key, "
        "rate limit or a reply that failed validation)."
    )
    awaiting_question_id: TutorQuestionId | None = None
    assessment: TutorAssessment | None = None
    events: list[TutorEvent]
    interruption: Interruption | None = Field(
        default=None, description="The turn the student interrupted to say this, if any."
    )
    resumes: Interruption | None = Field(
        default=None,
        description="After playing this turn, carry on with the interrupted turn from this beat "
        "(its earlier beats were heard; replaying them would be stale). Null: the lesson moved on "
        "and the interrupted turn must not be resumed.",
    )


# --- Session state -----------------------------------------------------------------------------
class TutorUnitProgress(ContractModel):
    unit_id: TutorUnitId
    title: str
    concept_id: ConceptId | None = None
    status: Literal["not_started", "in_progress", "mastered", "needs_review"]
    mastery: Confidence
    questions_asked: int = Field(ge=0)
    correct_answers: int = Field(ge=0)


PlanStatus = Literal["done", "current", "upcoming", "skipped"]


class PlanPhase(ContractModel):
    """One teaching phase of a lesson part, in order: explain, demonstrate, check."""

    phase: Literal["explain", "demonstrate", "check"]
    status: PlanStatus


class LessonPlanStep(ContractModel):
    kind: Literal["intro", "concept", "practice", "recap"]
    unit_id: TutorUnitId | None = None
    title: str
    goal: str | None = None
    status: PlanStatus
    phases: list[PlanPhase] = Field(default_factory=list)


class PlanObjective(ContractModel):
    objective_id: ObjectiveId | None = None
    description: str
    focus: bool = Field(default=False, description="The objective this session was started for.")


class LessonPlan(ContractModel):
    """The tutor's plan for the whole lesson and where the student is in it."""

    objectives: list[PlanObjective] = Field(default_factory=list)
    source: Literal["authored", "generated", "curriculum", "topic_pack"]
    fallback_reason: str | None = Field(
        default=None,
        description="Why a planned lesson wasn't used (no model, model error, invalid plan); "
        "the lesson was then built from the curriculum.",
    )
    steps: list[LessonPlanStep]
    resume_at: str = Field(description="Where the lesson carries on, in words for the student.")


class TutorSessionState(ContractModel):
    session_id: SessionId
    phase: TutorPhase
    preferences: TutorPreferences
    custom_instructions_adjusted: bool = Field(
        default=False, description="True when unsafe parts of custom instructions were ignored."
    )
    current_unit_id: TutorUnitId | None = None
    units: list[TutorUnitProgress]
    pending_question: TutorQuestion | None = None
    pace: PaceLabel
    strategy: TeachingStyle
    lesson_state: LessonState = Field(default_factory=lambda: "WAIT_FOR_ANSWER")
    lesson_title: str | None = Field(
        default=None, description="Blueprint lessons: the lesson's title (authored or planned)."
    )
    plan: LessonPlan | None = Field(
        default=None, description="The lesson plan and progress through it (null for old sessions)."
    )


# --- Student learning memory -------------------------------------------------------------------
class TutorConceptMastery(ContractModel):
    unit_id: TutorUnitId
    title: str
    concept_id: ConceptId | None = None
    mastery: Confidence
    status: Literal["weak", "developing", "secure", "not_started"]
    evidence_count: int = Field(ge=0)


class MisconceptionRecord(ContractModel):
    misconception_id: MisconceptionId
    label: str
    concept_id: ConceptId | None = None
    occurrences: int = Field(ge=1)
    last_seen_at: UtcDateTime
    resolved: bool = Field(description="Two or more later correct answers on the same concept.")
    examples: list[str] = Field(default_factory=list, description="The student's own answers.")


class IncorrectAnswerRecord(ContractModel):
    unit_id: TutorUnitId
    question: str
    student_answer: str
    verdict: AssessmentVerdict
    misconception_id: MisconceptionId | None = None
    diagnosis: str | None = None
    answered_at: UtcDateTime


class LearningPace(ContractModel):
    label: PaceLabel
    avg_response_seconds: float | None = None
    avg_attempts_per_question: float | None = None
    questions_answered: int = Field(ge=0)


class StyleEffectiveness(ContractModel):
    teaching_style: TeachingStyle
    times_used: int = Field(ge=0)
    times_helped: int = Field(ge=0, description="Followed by a correct answer.")


class TeachingStyleMemory(ContractModel):
    chosen: TeachingStyle | None = Field(default=None, description="Set by the student.")
    inferred: TeachingStyle | None = Field(
        default=None, description="The style that has helped this student most."
    )
    effectiveness: list[StyleEffectiveness] = Field(default_factory=list)
    personality: PersonalityId | None = None


class StudentLearningMemory(ContractModel):
    student_id: StudentId
    topic_id: TopicId
    concepts: list[TutorConceptMastery]
    weak_unit_ids: list[TutorUnitId]
    misconceptions: list[MisconceptionRecord]
    recent_incorrect_answers: list[IncorrectAnswerRecord]
    pace: LearningPace
    teaching_style: TeachingStyleMemory
    questions_answered: int = Field(ge=0)
    correct_answers: int = Field(ge=0)
    hints_used: int = Field(ge=0)
    alternative_explanations_requested: int = Field(ge=0)
    sessions_count: int = Field(ge=0)
    updated_at: UtcDateTime | None = None


# --- Teacher-facing learning signals (Virtual TA) ----------------------------------------------
class StruggleSignal(ContractModel):
    kind: Literal[
        "repeated_misconception",
        "stuck_on_question",
        "unit_not_mastered",
        "many_alternative_requests",
        "low_confidence",
    ]
    message: str
    unit_id: TutorUnitId | None = None
    misconception_id: MisconceptionId | None = None
    session_id: SessionId | None = None
    occurred_at: UtcDateTime


class StudentLearningSignal(ContractModel):
    student: UserSummary
    status: Literal["needs_attention", "progressing", "secure", "not_started"]
    headline: str = Field(description="One plain-English sentence for the teacher.")
    overall_mastery: Confidence | None = None
    weak_units: list[TutorConceptMastery]
    active_misconceptions: list[MisconceptionRecord]
    struggles: list[StruggleSignal]
    pace: LearningPace
    last_active_at: UtcDateTime | None = None


class ClassLearningSignals(ContractModel):
    class_id: ClassId
    topic_id: TopicId
    students: list[StudentLearningSignal]
    needs_attention_count: int = Field(ge=0)
    generated_at: UtcDateTime

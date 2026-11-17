"""Student AI instructor contracts: lesson sessions, chat messages and whiteboard actions.

Owner: Kabeer (P01–P04). Producer of `focus_misconception_id` context: Aiman (P15 assignments).
"""

from typing import Annotated, Literal

from pydantic import Field

from app.contracts.common import (
    AssignmentId,
    ContractModel,
    LessonId,
    MessageId,
    MisconceptionId,
    QuestionId,
    SessionId,
    StudentId,
    TopicId,
    UtcDateTime,
    WhiteboardActionId,
)


class LessonContext(ContractModel):
    """What the instructor is teaching. Sent when a session starts; echoed on the session."""

    topic_id: TopicId
    lesson_id: LessonId | None = None
    question_id: QuestionId | None = Field(
        default=None, description="Set when the student asks about a specific practice question."
    )
    assignment_id: AssignmentId | None = Field(
        default=None, description="Set when the session was opened from a revision assignment."
    )
    focus_misconception_id: MisconceptionId | None = Field(
        default=None, description="Misconception the lesson should address (revision lessons)."
    )


# --- Whiteboard actions (discriminated by `type`; extended by L03 later) ---
class WriteMathAction(ContractModel):
    type: Literal["write_math"] = "write_math"
    action_id: WhiteboardActionId
    latex: str
    label: str | None = Field(default=None, description="Optional step label, e.g. 'Step 2'.")


class WriteTextAction(ContractModel):
    type: Literal["write_text"] = "write_text"
    action_id: WhiteboardActionId
    text: str


class HighlightAction(ContractModel):
    type: Literal["highlight"] = "highlight"
    action_id: WhiteboardActionId
    target_action_id: WhiteboardActionId = Field(description="The board item to highlight.")
    color: Literal["yellow", "green", "red", "blue"] = "yellow"
    note: str | None = None


class ClearBoardAction(ContractModel):
    type: Literal["clear"] = "clear"
    action_id: WhiteboardActionId


WhiteboardAction = Annotated[
    WriteMathAction | WriteTextAction | HighlightAction | ClearBoardAction,
    Field(discriminator="type"),
]


# --- Sessions and messages ---
class StartLessonSessionRequest(ContractModel):
    student_id: StudentId
    context: LessonContext


class ChatMessage(ContractModel):
    message_id: MessageId
    session_id: SessionId
    role: Literal["student", "instructor"]
    text: str
    input_mode: Literal["text", "voice"] | None = Field(
        default=None, description="How the student produced the message; null for instructor."
    )
    speech_text: str | None = Field(
        default=None,
        description="Instructor only: plain wording for text-to-speech (no LaTeX).",
    )
    whiteboard_actions: list[WhiteboardAction] = Field(default_factory=list)
    created_at: UtcDateTime


class LessonSession(ContractModel):
    session_id: SessionId
    student_id: StudentId
    context: LessonContext
    status: Literal["active", "ended"]
    messages: list[ChatMessage] = Field(default_factory=list)
    created_at: UtcDateTime


class StudentMessageRequest(ContractModel):
    student_id: StudentId
    text: str = Field(min_length=1, max_length=4000)
    input_mode: Literal["text", "voice"] = "text"


class StudentMessageResponse(ContractModel):
    student_message: ChatMessage
    instructor_message: ChatMessage

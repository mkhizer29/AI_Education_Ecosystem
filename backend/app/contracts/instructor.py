"""Student AI instructor contracts: lesson sessions, chat messages and whiteboard actions.

Owner: Aiman (P01–P04). Producer of `focus_misconception_id` context: Kabeer (P15 assignments).
Adaptive tutoring (structured tutor events, personalities, learning memory) lives in
`app/contracts/tutor.py`; it is attached here through optional fields only, so P02 clients keep
working unchanged.
"""

from typing import Annotated, Literal

from pydantic import ConfigDict, Field

from app.contracts.common import (
    AssignmentId,
    ContractModel,
    LessonId,
    MessageId,
    MisconceptionId,
    ObjectiveId,
    QuestionId,
    SessionId,
    StudentId,
    TopicId,
    UtcDateTime,
    WhiteboardActionId,
)
from app.contracts.student_actions import BoardReference
from app.contracts.tutor import (
    Interruption,
    TutorMode,
    TutorPreferences,
    TutorQuestionId,
    TutorSessionState,
    TutorTurn,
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
    objective_id: ObjectiveId | None = Field(
        default=None,
        description="Learning objective to plan the lesson around. Without `lesson_id`, the "
        "lesson that covers it is chosen; if none does, one is planned for it.",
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
    style: Literal["heading", "bullet"] | None = Field(
        default=None,
        description="Revision-note layout: a section heading or a bullet point. Null = a line.",
    )


class HighlightAction(ContractModel):
    type: Literal["highlight"] = "highlight"
    action_id: WhiteboardActionId
    target_action_id: WhiteboardActionId = Field(description="The board item to highlight.")
    color: Literal["yellow", "green", "red", "blue"] = "yellow"
    note: str | None = None


class ClearBoardAction(ContractModel):
    type: Literal["clear"] = "clear"
    action_id: WhiteboardActionId


# --- Visual actions (approved shape: docs/proposals/whiteboard-visual-actions.md) ---
# The frontend renderer registry (whiteboard/visuals/registry.tsx) already validates and draws
# these. Everything is data: expressions are parsed by an allow-listed parser, never evaluated.
ParameterName = Annotated[str, Field(pattern=r"^[a-df-wz]$", description="Not x, y or e.")]


class PlotFunctionSpec(ContractModel):
    expression: str = Field(max_length=200, description="Right-hand side in x, e.g. '2*x + 1'.")
    label: str | None = Field(default=None, max_length=60)


class PlotParameter(ContractModel):
    name: ParameterName
    value: float
    min: float
    max: float


class PlotPoint(ContractModel):
    x: float
    y: float
    label: str | None = Field(default=None, max_length=30)


class PlotAnimation(ContractModel):
    parameter: ParameterName


class PlotFunctionAction(ContractModel):
    type: Literal["plot_function"] = "plot_function"
    action_id: WhiteboardActionId
    title: str | None = Field(default=None, max_length=120)
    functions: list[PlotFunctionSpec] = Field(min_length=1, max_length=3)
    x_range: list[float] = Field(default_factory=lambda: [-10.0, 10.0], min_length=2, max_length=2)
    y_range: list[float] = Field(default_factory=lambda: [-10.0, 10.0], min_length=2, max_length=2)
    parameters: list[PlotParameter] = Field(default_factory=list, max_length=4)
    points: list[PlotPoint] = Field(default_factory=list, max_length=20)
    animate: PlotAnimation | None = None


class GeoPoint(ContractModel):
    id: str = Field(max_length=10)
    x: float = Field(ge=-1, le=11, description="0-10 drawing box, y up.")
    y: float = Field(ge=-1, le=11)
    label: str | None = Field(default=None, max_length=12)


class GeoSegment(ContractModel):
    from_: str = Field(alias="from", max_length=10)
    to: str = Field(max_length=10)
    label: str | None = Field(default=None, max_length=12)

    model_config = ConfigDict(extra="forbid", populate_by_name=True, serialize_by_alias=True)


class GeoPolygon(ContractModel):
    points: list[str] = Field(min_length=3, max_length=26)


class GeoCircle(ContractModel):
    center: str = Field(max_length=10)
    radius: float = Field(gt=0, le=10)


class GeoRightAngle(ContractModel):
    vertex: str = Field(max_length=10)
    a: str = Field(max_length=10)
    b: str = Field(max_length=10)


class DrawGeometryAction(ContractModel):
    type: Literal["draw_geometry"] = "draw_geometry"
    action_id: WhiteboardActionId
    title: str | None = Field(default=None, max_length=120)
    points: list[GeoPoint] = Field(min_length=1, max_length=26)
    segments: list[GeoSegment] = Field(default_factory=list, max_length=50)
    polygons: list[GeoPolygon] = Field(default_factory=list, max_length=10)
    circles: list[GeoCircle] = Field(default_factory=list, max_length=10)
    right_angles: list[GeoRightAngle] = Field(default_factory=list, max_length=10)


class FigurePart(ContractModel):
    """One labelled part of a drawn figure (a cell, an organ, apparatus)."""

    id: str = Field(pattern=r"^[a-z][a-z0-9_]{0,15}$")
    shape: Literal["ellipse", "blob", "dots", "rounded_rect"] = Field(
        default_factory=lambda: "ellipse",
        description="blob: hand-drawn closed outline (membranes); dots: speckles (cytoplasm).",
    )
    x: float = Field(ge=-1, le=11, description="Centre. Drawing box is x 0-10, y 0-7, y up.")
    y: float = Field(ge=-1, le=8)
    rx: float = Field(gt=0, le=6)
    ry: float = Field(gt=0, le=4)
    rotate: float = Field(default_factory=lambda: 0.0, ge=-180, le=180)
    fill: Literal["none", "soft", "pink", "purple", "orange", "green", "blue"] = Field(
        default_factory=lambda: "none"
    )
    detail: Literal["none", "cristae", "nucleolus", "chloroplast"] = Field(
        default_factory=lambda: "none"
    )
    label: str | None = Field(default=None, max_length=24)
    label_x: float | None = Field(default=None, ge=-1, le=11)
    label_y: float | None = Field(default=None, ge=-1, le=8)


class DrawFigureAction(ContractModel):
    """A labelled diagram drawn part by part. `layer_of` adds parts to an earlier figure in the
    same message, so a diagram can be built up over several spoken beats."""

    type: Literal["draw_figure"] = "draw_figure"
    action_id: WhiteboardActionId
    title: str | None = Field(default=None, max_length=120)
    parts: list[FigurePart] = Field(min_length=1, max_length=12)
    layer_of: WhiteboardActionId | None = None


WhiteboardAction = Annotated[
    WriteMathAction
    | WriteTextAction
    | HighlightAction
    | ClearBoardAction
    | PlotFunctionAction
    | DrawGeometryAction
    | DrawFigureAction,
    Field(discriminator="type"),
]


# --- Sessions and messages ---
class StartLessonSessionRequest(ContractModel):
    student_id: StudentId
    context: LessonContext
    mode: TutorMode = Field(
        default_factory=lambda: "adaptive",
        description="adaptive: the teaching engine leads one concept at a time and opens the "
        "lesson itself; chat: the original free-form P02 conversation.",
    )
    preferences: TutorPreferences | None = Field(
        default=None, description="Adaptive mode only. Defaults: supportive_friend, auto pace."
    )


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
    tutor: TutorTurn | None = Field(
        default=None,
        description="Adaptive sessions, instructor messages only: the structured turn (move, "
        "assessment, ordered events). Null in chat mode.",
    )
    created_at: UtcDateTime


class LessonSession(ContractModel):
    session_id: SessionId
    student_id: StudentId
    context: LessonContext
    status: Literal["active", "ended"]
    mode: TutorMode = Field(
        default_factory=lambda: "chat", description="adaptive or chat (see the request)."
    )
    tutor: TutorSessionState | None = Field(
        default=None, description="Adaptive sessions only: plan progress and pending question."
    )
    messages: list[ChatMessage] = Field(default_factory=list)
    created_at: UtcDateTime


class StudentMessageRequest(ContractModel):
    student_id: StudentId
    text: str = Field(min_length=1, max_length=4000)
    input_mode: Literal["text", "voice"] = "text"
    question_id: TutorQuestionId | None = Field(
        default=None,
        description="Adaptive mode: set when the text is an answer submitted through the answer "
        "widget of this question. 409 `conflict` when the tutor has already moved on from it.",
    )
    interruption: Interruption | None = Field(
        default=None,
        description="Adaptive mode: sent while the tutor was still presenting a turn (the student "
        "cut in). Ignored unless it names the session's latest tutor turn.",
    )
    board_ref: BoardReference | None = Field(
        default=None,
        description="Adaptive mode: the board item the student marked to ask about (FYP-25).",
    )
    client_at: UtcDateTime | None = Field(
        default=None,
        description="When the student acted, by the device's clock (e.g. when they stopped "
        "speaking). Stored with the action; the server's own time is kept too.",
    )


class StudentMessageResponse(ContractModel):
    student_message: ChatMessage
    instructor_message: ChatMessage

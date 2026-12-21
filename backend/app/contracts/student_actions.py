"""Multimodal student input in a lesson (FYP-25).

Whatever the student does (types, speaks, answers through a widget, or marks the board), it is
recorded as one `StudentAction` with the same shape: how it came in (`modality`), what it meant
(`intent`), when it happened (on the device and on the server), and any structure (the question
answered, the tutor turn cut into, the board item marked). The tutor's language model receives
that same object, so it never has to guess where a message came from.

A board mark (circle, underline, highlight, tap) only counts as pointing at an item when the
browser is sure enough (`confidence >= BOARD_CONFIDENCE`). Below that it is recorded but not
interpreted, and the classroom asks the student to tap the line they mean instead.
"""

from typing import Literal

from pydantic import Field

from app.contracts.common import (
    ContractModel,
    MessageId,
    SessionId,
    UtcDateTime,
    WhiteboardActionId,
    _prefixed_id,
)
from app.contracts.tutor import Interruption, StudentIntent, TutorQuestionId

StudentActionId = _prefixed_id("act", "act_4b3c2d1e0f9a8b7c")
BOARD_CONFIDENCE = 0.6

BoardGesture = Literal["circle", "underline", "highlight", "tap"]
Modality = Literal["text", "voice", "board", "widget"]


class BoardReference(ContractModel):
    """A mark the student made on the tutor's board, and the item the browser thinks it means."""

    message_id: MessageId
    action_id: WhiteboardActionId
    gesture: BoardGesture
    confidence: float = Field(
        ge=0,
        le=1,
        description=f"How sure the browser is that the mark means this item. Below "
        f"{BOARD_CONFIDENCE} it is recorded but not interpreted.",
    )


class BoardItem(BoardReference):
    interpreted: bool = Field(description="True when the mark was taken to mean this item.")
    text: str | None = Field(default=None, description="What the item says, as written.")


class StudentAction(ContractModel):
    action_id: StudentActionId
    session_id: SessionId
    message_id: MessageId = Field(description="The student message this action produced.")
    modality: Modality
    intent: StudentIntent | None = None
    text: str
    question_id: TutorQuestionId | None = None
    interruption: Interruption | None = None
    board: BoardItem | None = None
    client_at: UtcDateTime | None = Field(
        default=None, description="When the student acted, by the device's clock."
    )
    received_at: UtcDateTime


class StudentActionList(ContractModel):
    session_id: SessionId
    actions: list[StudentAction] = Field(description="Oldest first.")

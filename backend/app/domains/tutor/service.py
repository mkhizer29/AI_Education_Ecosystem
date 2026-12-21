"""Adaptive tutor orchestration on top of the P02 instructor sessions and messages.

A session is adaptive when it has a `tutor_session_states` row. Each student message runs:
  engine.step (decide)  ->  compose (phrase + choreograph)  ->  memory.apply_turn (remember)
and the student message, the instructor reply, the reply's `TutorTurn` and the new engine state
are committed in one transaction. Language-model failures never block a turn: the composer
falls back to built-in wording, so the lesson also runs with no API key at all.
"""

import logging
from datetime import UTC, datetime
from random import Random
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.contracts.instructor import ChatMessage, StudentMessageResponse
from app.contracts.student_actions import (
    BOARD_CONFIDENCE,
    BoardReference,
    StudentAction,
    StudentActionList,
)
from app.contracts.tutor import (
    Interruption,
    StudentLearningMemory,
    TutorPreferences,
    TutorSessionState,
    TutorTurn,
    TutorUnitProgress,
    UpdateTutorPreferencesRequest,
)
from app.core.config import Settings
from app.core.errors import AppError, not_found
from app.db.base import new_id, utcnow
from app.db.models import (
    LessonMessageRow,
    LessonSessionRow,
    MisconceptionRow,
    RevisionAssignmentRow,
    StudentActionRow,
    TopicRow,
    TutorMessageTurnRow,
    TutorSessionStateRow,
    UserRow,
)
from app.domains.learning import curriculum_service, mappers
from app.domains.tutor import compose, engine, memory, safety
from app.domains.tutor import plan as lesson_plan
from app.domains.tutor.blueprint import BlueprintPack
from app.domains.tutor.lesson_planner import plan as plan_lesson
from app.domains.tutor.packs import pack_for
from app.domains.tutor.topics.generic import GenericPack

logger = logging.getLogger("app.tutor")


def clock() -> datetime:
    """Current UTC time; tests replace it to simulate response times."""
    return utcnow()


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _topic_phrase(name: str) -> str:
    """ "Photosynthesis" -> "photosynthesis" for mid-sentence use; keeps acronyms like "DNA"."""
    return name if not name or name[:2].isupper() else name[0].lower() + name[1:]


def _first_name(display_name: str) -> str:
    return (display_name or "").split("(")[0].strip().split(" ")[0] or "there"


def _model(settings: Settings | None, model_factory: Any) -> Any:
    if settings is None or model_factory is None:
        return None
    try:
        return model_factory(settings)
    except AppError as exc:  # not configured / unsupported provider: built-in wording
        logger.info("Tutor running without a language model (%s)", exc.code)
        return None


def _labels(db: Session, topic_id: str) -> None:
    rows = db.scalars(select(MisconceptionRow).where(MisconceptionRow.topic_id == topic_id)).all()
    compose.set_misconception_labels({r.id: r.label for r in rows})


def is_adaptive(db: Session, session_id: str) -> bool:
    return db.get(TutorSessionStateRow, session_id) is not None


def _next_position(db: Session, session_id: str) -> int:
    last = db.scalar(
        select(func.max(LessonMessageRow.position)).where(LessonMessageRow.session_id == session_id)
    )
    return 0 if last is None else last + 1


def _interrupted(
    db: Session, session_id: str, interruption: Interruption | None
) -> tuple[dict[str, Any] | None, bool]:
    """The turn the student really cut into, and whether they had already heard its question.

    Valid targets: the latest tutor turn, or the turn it leads back into (after a cut-in, the
    reply answers it and the classroom carries on with the original turn, which can be cut into
    again). Cutting into such a reply still owes the rest of the original turn, so the result
    then points at the original turn, at the beat the student had reached. Anything else (an
    older turn, a beat that doesn't exist) is stale and ignored: a normal message."""
    if interruption is None:
        return None, True
    latest = db.scalar(
        select(LessonMessageRow)
        .where(LessonMessageRow.session_id == session_id, LessonMessageRow.role == "instructor")
        .order_by(LessonMessageRow.position.desc())
        .limit(1)
    )
    latest_turn = db.get(TutorMessageTurnRow, latest.id) if latest else None
    if latest is None or latest_turn is None:
        return None, True
    owed = latest_turn.turn.get("resumes")  # the original turn this reply leads back into
    if interruption.message_id == latest.id and owed:
        target = dict(owed)
    elif interruption.message_id == latest.id or (
        owed and interruption.message_id == owed["message_id"]
    ):
        target = interruption.model_dump(mode="json")
    else:
        logger.info("Ignored a stale interruption of %s", interruption.message_id)
        return None, True
    turn = db.get(TutorMessageTurnRow, target["message_id"])
    events = (turn.turn.get("events") if turn else None) or []
    beats = [e["beat"] for e in events if e.get("type") == "speak"]
    if not beats or target["beat"] > max(beats):
        return None, True
    asked_at, last = None, None
    for e in events:
        if e.get("type") == "speak":
            last = e["beat"]
        elif e.get("type") == "ask_question":
            asked_at = last
    return target, asked_at is None or target["beat"] >= asked_at


def _board_text(actions: list[dict[str, Any]], target: dict[str, Any]) -> str | None:
    """What a board item says: its text or maths, or a drawing's title and labels (with the labels
    of the layers drawn onto it)."""
    kind = target.get("type")
    if kind == "write_text":
        return str(target.get("text") or "") or None
    if kind == "write_math":
        label = f"{target['label']}: " if target.get("label") else ""
        return f"{label}${target.get('latex')}$"
    if kind == "draw_figure":
        parts = [p for a in actions if a is target or a.get("layer_of") == target.get("action_id")
                 for p in a.get("parts") or []]  # fmt: skip
        labels = [str(p["label"]).split(":")[0] for p in parts if p.get("label")]
        title = str(target.get("title") or "A diagram")
        return f"{title}: {', '.join(labels)}" if labels else title
    if kind in ("plot_function", "draw_geometry"):
        return str(target.get("title") or "The graph")
    return None


def _board_item(db: Session, session_id: str, ref: BoardReference | None) -> dict[str, Any] | None:
    """The board item a mark points at, read from the tutor's own message. It is interpreted only
    when the browser was sure enough and the item really is on that message's board; otherwise
    it is recorded as it came, uninterpreted, and the message is read as plain text."""
    if ref is None:
        return None
    item = ref.model_dump(mode="json") | {"interpreted": False, "text": None}
    message = db.get(LessonMessageRow, ref.message_id)
    if message is None or message.session_id != session_id or message.role != "instructor":
        return item
    actions = list(message.whiteboard_actions or [])
    target = next((a for a in actions if a.get("action_id") == ref.action_id), None)
    if target is None:
        return item
    item["text"] = _board_text(actions, target)
    item["interpreted"] = bool(item["text"]) and ref.confidence >= BOARD_CONFIDENCE
    return item


def _utc(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _turn_contract(
    plan: engine.TurnPlan,
    state: dict[str, Any],
    composed: compose.Composed,
    interruption: dict[str, Any] | None = None,
) -> dict[str, Any]:
    unit = engine.current_unit(state)
    assessment = None
    if plan.intent or plan.assessment:
        a = plan.assessment
        assessment = {
            "intent": plan.intent or "other",
            "question_id": None,
            "verdict": a.verdict if a else None,
            "misconception": (
                {
                    "misconception_id": a.misconception_id,
                    "label": compose._misconception_label(a.misconception_id),
                    "confidence": a.confidence or 0.5,
                }
                if a and a.misconception_id
                else None
            ),
            "diagnosis": a.diagnosis if a else None,
            "correct_parts": a.correct_parts if a else [],
            "missing_parts": a.missing_parts if a else [],
            "method": a.method if a else "none",
            "response_seconds": round(plan.response_seconds, 1)
            if plan.response_seconds is not None
            else None,
        }
    states = engine.lesson_states(plan)
    state["lesson_state"] = states[-1]
    turn = {
        "move": plan.move,
        "phase": state["phase"],
        "stage": plan.stage,
        "lesson_state": states[-1],
        "lesson_states": states,
        "unit_id": unit["unit_id"],
        "unit_title": unit["title"],
        "concept_id": unit["concept_id"],
        "unit_index": state["unit_index"],
        "unit_count": len(state["units"]),
        "mastery": round(unit["mastery"], 4),
        "strategy": state["strategy"],
        "personality": state["prefs"]["personality"],
        "rendered_by": composed.rendered_by,
        "awaiting_question_id": (state.get("pending") or {}).get("question_id"),
        "assessment": assessment,
        "events": composed.events,
        "interruption": interruption,
        "resumes": interruption if interruption and plan.resume else None,
    }
    return TutorTurn.model_validate(turn).model_dump(mode="json")


def _instructor_row(
    session_id: str, position: int, composed: compose.Composed, at: datetime
) -> LessonMessageRow:
    return LessonMessageRow(
        id=new_id("msg"), session_id=session_id, position=position, role="instructor",
        text=composed.text, input_mode=None, speech_text=composed.speech_text,
        whiteboard_actions=composed.whiteboard_actions, created_at=at,
    )  # fmt: skip


# --- Session lifecycle -------------------------------------------------------------------------
def open_session(
    db: Session,
    session: LessonSessionRow,
    preferences: TutorPreferences | None,
    settings: Settings | None,
    model_factory: Any,
    objective_id: str | None = None,
) -> None:
    """Create the engine state and the tutor's opening message (caller commits)."""
    prefs = (preferences or TutorPreferences()).model_dump()
    custom, adjusted = safety.sanitize_custom_instructions(prefs.get("custom_instructions"))
    prefs["custom_instructions"] = custom
    topic = curriculum_service.get_topic(db, session.topic_id)
    model = _model(settings, model_factory)
    pack = pack_for(topic, session.lesson_id)
    lesson = curriculum_service.get_lesson(db, session.lesson_id) if session.lesson_id else None
    objective = next((o.description for o in topic.objectives if o.objective_id == objective_id),
                     None)  # fmt: skip
    fallback_reason = None
    if pack is None:
        # No authored lesson and no hand-built pack: plan one (model) or build from curriculum.
        outcome = plan_lesson(model, topic, lesson, objective)
        pack, fallback_reason = BlueprintPack(outcome.blueprint), outcome.fallback_reason
    student = db.get(UserRow, session.student_id)
    known = memory.find(db, session.student_id, session.topic_id)
    data = memory.start_session((known.data if known else None) or {}, prefs)
    state = engine.new_state(
        pack,
        topic_id=session.topic_id,
        student_name=_first_name(student.display_name if student else ""),
        preferences=prefs,
        custom_clean=custom,
        custom_adjusted=adjusted,
        prior_mastery=memory.prior_mastery(data),
        focus_misconception_id=session.focus_misconception_id,
        chosen_style=data.get("chosen_style"),
        inferred_style=memory.inferred_style(data),
    )
    state["inferred_style"] = memory.inferred_style(data)
    state["topic_name"] = _topic_phrase(topic.name)
    state["subject_name"] = topic.subject.name
    state["is_maths"] = "math" in topic.subject.name.lower()
    if isinstance(pack, BlueprintPack):
        # Stored, so a refresh (or a later turn) teaches exactly the same lesson.
        state["blueprint"] = pack.blueprint.model_dump(mode="json")
    state["plan_meta"] = lesson_plan.meta(
        topic,
        lesson.objective_ids if lesson else None,
        pack.units(),
        source=pack.blueprint.source if isinstance(pack, BlueprintPack) else "topic_pack",
        fallback_reason=fallback_reason,
        objective_id=objective_id,
    )
    _labels(db, session.topic_id)
    now = clock()
    plan = engine.opening(state, pack, session.id, now)
    composed = compose.compose(
        plan,
        state,
        pack,
        Random(f"{session.id}:open"),
        model=model,
        history=[],
        memory_summary=memory.summary_for_model(data),
    )
    # Writing starts only now that the AI call is over. The session row goes first: messages refer
    # to it, and it takes the write lock, so the profile is then read and created by one start only.
    db.flush()
    profile = memory.load(db, session.student_id, session.topic_id)
    if known is not None:
        db.refresh(profile)  # another lesson may have updated it meanwhile
    profile.data = memory.start_session(profile.data or {}, prefs)
    row = _instructor_row(session.id, 0, composed, now)
    db.add(row)
    db.flush()
    db.add(
        TutorMessageTurnRow(
            message_id=row.id, session_id=session.id, turn=_turn_contract(plan, state, composed)
        )
    )
    db.add(TutorSessionStateRow(session_id=session.id, state=state))


def handle_message(
    db: Session,
    session: LessonSessionRow,
    text: str,
    input_mode: str,
    settings: Settings,
    model_factory: Any,
    question_id: str | None = None,
    interruption: Interruption | None = None,
    board_ref: BoardReference | None = None,
    client_at: datetime | None = None,
) -> StudentMessageResponse:
    state_row = db.get(TutorSessionStateRow, session.id)
    assert state_row is not None
    state = _copy(state_row.state)
    topic = curriculum_service.get_topic(db, session.topic_id)
    pack = pack_for(topic, session.lesson_id, state) or GenericPack(topic)
    _labels(db, session.topic_id)
    now = clock()
    student_at = now

    pending_id = (state.get("pending") or {}).get("question_id")
    if question_id is not None and question_id != pending_id:
        # A repeated click or a second tab: never mark an answer against a different question.
        raise AppError(
            409,
            "conflict",
            "The tutor has already moved on from that question.",
            {"id": session.id, "reason": "stale_question", "pending_question_id": pending_id},
        )
    cut_in, heard = _interrupted(db, session.id, interruption)
    board = _board_item(db, session.id, board_ref) if question_id is None else None
    plan = engine.step(
        state,
        pack,
        session.id,
        text,
        now,
        answering=question_id is not None,
        interrupted_before_question=cut_in is not None and not heard,
        about=board["text"] if board and board["interpreted"] else None,
        board_unclear=board is not None and not board["interpreted"],
    )
    student_message_id = new_id("msg")
    action = {
        "action_id": new_id("act"), "session_id": session.id, "message_id": student_message_id,
        "modality": "widget" if question_id else "board" if board else input_mode,
        "intent": plan.intent, "text": text, "question_id": question_id,
        "interruption": cut_in, "board": board,
        "client_at": _utc(client_at).isoformat() if client_at else None,
        "received_at": now.isoformat(),
    }  # fmt: skip
    # One shape everywhere: what the model sees, what is stored and what the API returns.
    action = StudentAction.model_validate(action).model_dump(mode="json")
    profile = memory.load(db, session.student_id, session.topic_id)
    data = memory.apply_turn(
        db,
        profile.data or {},
        state,
        plan,
        student_id=session.student_id,
        topic_id=session.topic_id,
        session_id=session.id,
        now=now,
    )
    history_rows = list(
        db.scalars(
            select(LessonMessageRow)
            .where(LessonMessageRow.session_id == session.id)
            .order_by(LessonMessageRow.position)
        )
    )
    composed = compose.compose(
        plan,
        state,
        pack,
        Random(f"{session.id}:{state['turn']}"),
        model=_model(settings, model_factory),
        student_text=text,
        history=compose.history_for_model(history_rows),
        memory_summary=memory.summary_for_model(data),
        student_action=action,
    )
    position = _next_position(db, session.id)
    student_row = LessonMessageRow(
        id=student_message_id, session_id=session.id, position=position, role="student", text=text,
        input_mode=input_mode, speech_text=None, whiteboard_actions=[], created_at=student_at,
    )  # fmt: skip
    instructor_row = _instructor_row(session.id, position + 1, composed, clock())
    turn = _turn_contract(plan, state, composed, cut_in)
    db.add_all([student_row, instructor_row])
    try:
        db.flush()  # fails here when two messages took the same position
        db.add(TutorMessageTurnRow(message_id=instructor_row.id, session_id=session.id, turn=turn))
        db.add(StudentActionRow(
            id=action["action_id"], session_id=session.id, student_id=session.student_id,
            message_id=student_message_id, modality=action["modality"],
            action=action, received_at=now,
        ))  # fmt: skip
        state_row.state = state
        profile.data = data
        _sync_assignment(db, session, completed=plan.completed)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise AppError(
            409,
            "conflict",
            "Another message was sent to this session at the same time. Please resend.",
            {"id": session.id},
        ) from exc
    return StudentMessageResponse(
        student_message=message(student_row, None),
        instructor_message=message(instructor_row, turn),
    )


def _copy(value: Any) -> Any:
    import copy

    return copy.deepcopy(value)


def _sync_assignment(db: Session, session: LessonSessionRow, completed: bool) -> None:
    if not session.assignment_id:
        return
    row = db.get(RevisionAssignmentRow, session.assignment_id)
    if row is None:
        return
    if completed:
        row.status = "completed"
    elif row.status == "assigned":
        row.status = "in_progress"


# --- Read models -------------------------------------------------------------------------------
def message(row: LessonMessageRow, turn: dict[str, Any] | None) -> ChatMessage:
    return ChatMessage.model_validate({
        "message_id": row.id, "session_id": row.session_id, "role": row.role, "text": row.text,
        "input_mode": row.input_mode, "speech_text": row.speech_text,
        "whiteboard_actions": row.whiteboard_actions or [], "tutor": turn,
        "created_at": _aware(row.created_at),
    })  # fmt: skip


def turns_for(db: Session, session_id: str) -> dict[str, dict[str, Any]]:
    rows = db.scalars(
        select(TutorMessageTurnRow).where(TutorMessageTurnRow.session_id == session_id)
    ).all()
    return {r.message_id: r.turn for r in rows}


def state_contract(session_id: str, state: dict[str, Any]) -> TutorSessionState:
    pending = state.get("pending")
    return TutorSessionState(
        session_id=session_id,
        phase=state["phase"],
        preferences=compose._prefs_model(state),
        custom_instructions_adjusted=state.get("custom_adjusted", False),
        current_unit_id=engine.current_unit(state)["unit_id"],
        units=[
            TutorUnitProgress(
                unit_id=u["unit_id"],
                title=u["title"],
                concept_id=u["concept_id"],
                status=u["status"],
                mastery=round(u["mastery"], 4),
                questions_asked=u["asked"],
                correct_answers=u["correct"],
            )  # fmt: skip
            for u in state["units"]
        ],
        pending_question=compose.question_contract(state) if pending else None,
        pace=engine.pace_label(state),
        strategy=state["strategy"],
        lesson_state=state.get("lesson_state") or "WAIT_FOR_ANSWER",
        lesson_title=(state.get("blueprint") or {}).get("title"),
        plan=lesson_plan.lesson_plan(state),
    )


def get_state(db: Session, session_id: str) -> TutorSessionState:
    row = db.get(TutorSessionStateRow, session_id)
    if row is None:
        if db.get(LessonSessionRow, session_id) is None:
            raise not_found("Session", session_id)
        raise AppError(
            409,
            "conflict",
            "This session is in chat mode, not adaptive mode.",
            {"id": session_id, "reason": "not_adaptive"},
        )
    return state_contract(session_id, row.state)


def update_preferences(
    db: Session, session_id: str, body: UpdateTutorPreferencesRequest
) -> TutorSessionState:
    session = db.get(LessonSessionRow, session_id)
    if session is None or session.student_id != body.student_id:
        raise not_found("Session", session_id)
    row = db.get(TutorSessionStateRow, session_id)
    if row is None:
        raise AppError(
            409,
            "conflict",
            "This session is in chat mode, not adaptive mode.",
            {"id": session_id, "reason": "not_adaptive"},
        )
    state = _copy(row.state)
    changes = body.model_dump(exclude_unset=True, exclude={"student_id"})
    if "personality" in changes and changes["personality"] is None:
        changes.pop("personality")
    for field in ("intensity", "pace", "mild_language"):
        if field in changes and changes[field] is None:
            changes.pop(field)
    if "custom_instructions" in changes:
        clean, adjusted = safety.sanitize_custom_instructions(changes["custom_instructions"])
        changes["custom_instructions"] = clean
        state["custom_clean"], state["custom_adjusted"] = clean, adjusted
    state["prefs"].update(changes)
    if changes.get("teaching_style"):
        state["strategy"] = changes["teaching_style"]
    row.state = state
    profile = memory.load(db, session.student_id, session.topic_id)
    data = {**memory.empty_profile(), **(profile.data or {})}
    if "teaching_style" in changes:
        data["chosen_style"] = changes["teaching_style"]
    data["personality"] = state["prefs"]["personality"]
    profile.data = data
    db.commit()
    return state_contract(session_id, state)


def learning_memory(db: Session, student_id: str, topic_id: str) -> StudentLearningMemory:
    mappers.get_user(db, student_id, "student")
    if db.get(TopicRow, topic_id) is None:
        raise not_found("Topic", topic_id)
    profile = memory.find(db, student_id, topic_id)
    return memory.to_contract(student_id, topic_id, profile.data if profile else {})


def student_actions(db: Session, session_id: str, student_id: str) -> StudentActionList:
    """Everything the student did in this lesson, in order (FYP-25). Their own lessons only."""
    session = db.get(LessonSessionRow, session_id)
    if session is None or session.student_id != student_id:
        raise not_found("Session", session_id)
    rows = db.scalars(
        select(StudentActionRow)
        .where(StudentActionRow.session_id == session_id)
        .order_by(StudentActionRow.received_at, StudentActionRow.id)
    )
    return StudentActionList(
        session_id=session_id, actions=[StudentAction.model_validate(r.action) for r in rows]
    )

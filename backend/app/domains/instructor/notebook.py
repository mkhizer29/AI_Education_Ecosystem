"""Saved lessons and the revision notebook (FYP-27).

Nothing extra is recorded to make this work: lessons are already saved turn by turn (messages
with their board actions, each turn's `TutorTurn`, and the engine state). This module reads them
back for the student who owns them:

* `saved_lessons`: their adaptive lessons, most recently active first, with progress and where
  each one resumes;
* `review`: one lesson as a notebook: the board's revision notes (headings and bullets, merged
  across boards), a summary (mastered, to revisit, the mistakes they fixed with the right idea),
  the transcript and their own notes;
* `save_my_notes`: the student's own notes for a lesson.

Ownership: a session is only ever returned to its own student. Asking for someone else's lesson
gets the same 404 as a lesson that doesn't exist, so session ids can't be probed.
"""

from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.contracts.notebook import (
    LessonCorrection,
    LessonReview,
    LessonReviewSummary,
    MyNotes,
    NoteSection,
    SavedLesson,
    SavedLessonList,
    SavedLessonProgress,
    SaveMyNotesRequest,
    TranscriptLine,
)
from app.core.errors import not_found
from app.db.base import utcnow
from app.db.models import (
    LessonMessageRow,
    LessonRow,
    LessonSessionRow,
    MisconceptionRow,
    StudentLessonNoteRow,
    TopicRow,
    TutorMessageTurnRow,
    TutorSessionStateRow,
)
from app.domains.tutor import plan as lesson_plan

from .context import require_student

MAX_POINTS_PER_SECTION = 14
AGENDA_HEADING = "Today's lesson"


def _utc(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def owned_session(db: Session, session_id: str, student_id: str) -> LessonSessionRow:
    """The session if it belongs to this student; otherwise the same 404 as a missing one."""
    row = db.get(LessonSessionRow, session_id)
    if row is None or row.student_id != student_id:
        raise not_found("Session", session_id)
    return row


def _title(db: Session, row: LessonSessionRow, state: dict[str, Any] | None) -> str:
    title = ((state or {}).get("blueprint") or {}).get("title")
    if not title and row.lesson_id:
        lesson = db.get(LessonRow, row.lesson_id)
        title = lesson.title if lesson else None
    if not title:
        topic = db.get(TopicRow, row.topic_id)
        title = topic.name if topic else row.topic_id
    return str(title)


def _progress(state: dict[str, Any]) -> SavedLessonProgress:
    total = len(state["units"])
    done = total if state.get("completed") else min(state["unit_index"], total)
    return SavedLessonProgress(
        parts_done=done, parts_total=total, percent=round(100 * done / total) if total else 0
    )


# --- Saved lessons -------------------------------------------------------------------------------
def saved_lessons(db: Session, student_id: str) -> SavedLessonList:
    require_student(db, student_id)
    last_message = (
        select(LessonMessageRow.session_id, func.max(LessonMessageRow.created_at).label("last"))
        .group_by(LessonMessageRow.session_id)
        .subquery()
    )
    rows = db.execute(
        select(LessonSessionRow, TutorSessionStateRow, last_message.c.last)
        .join(TutorSessionStateRow, TutorSessionStateRow.session_id == LessonSessionRow.id)
        .join(last_message, last_message.c.session_id == LessonSessionRow.id)
        .where(LessonSessionRow.student_id == student_id)
        .order_by(last_message.c.last.desc())
    ).all()
    noted = set(
        db.scalars(
            select(StudentLessonNoteRow.session_id).where(
                StudentLessonNoteRow.student_id == student_id, StudentLessonNoteRow.text != ""
            )
        )
    )
    topics = {t.id: t.name for t in db.scalars(select(TopicRow))}
    lessons = []
    for session, state_row, last in rows:
        state = state_row.state
        lessons.append(
            SavedLesson(
                session_id=session.id,
                topic_id=session.topic_id,
                topic_name=topics.get(session.topic_id, session.topic_id),
                lesson_id=session.lesson_id,
                title=_title(db, session, state),
                status="completed" if state.get("completed") else "in_progress",
                progress=_progress(state),
                resume_at=lesson_plan.resume_at(state),
                has_my_notes=session.id in noted,
                started_at=_utc(session.created_at),
                last_active_at=_utc(last),
            )
        )
    return SavedLessonList(student_id=student_id, lessons=lessons)


# --- The notebook --------------------------------------------------------------------------------
def _add(section: NoteSection, point: str) -> None:
    point = " ".join(point.split())
    if point and point not in section.points and len(section.points) < MAX_POINTS_PER_SECTION:
        section.points.append(point)


def notes_from(messages: list[LessonMessageRow], titles: dict[str, str]) -> list[NoteSection]:
    """The board's revision notes, in the order they were written. A heading written again on a
    later board (a part re-taught) adds to the same section instead of repeating it."""
    sections: dict[str, NoteSection] = {}
    current: NoteSection | None = None
    for m in messages:
        for action in m.whiteboard_actions or []:
            if action.get("type") != "write_text":
                continue
            text, style = str(action.get("text") or ""), action.get("style")
            if style == "heading":
                current = sections.setdefault(text, NoteSection(heading=text, points=[]))
            elif current is not None and (style == "bullet" or current.heading == AGENDA_HEADING):
                _add(current, text)
    found = [s for s in sections.values() if s.points]
    if found:
        return found
    # Lessons that write worked steps rather than notes (the maths pack): each part's lines.
    by_part: dict[str, NoteSection] = {}
    for m in messages:
        part = titles.get(m.id)
        if not part:
            continue
        for action in m.whiteboard_actions or []:
            if action.get("type") == "write_math" and action.get("latex"):
                label = f"{action['label']}: " if action.get("label") else ""
                _add(by_part.setdefault(part, NoteSection(heading=part, points=[])),
                     f"{label}${action['latex']}$")  # fmt: skip
            elif action.get("type") == "write_text" and action.get("text"):
                _add(by_part.setdefault(part, NoteSection(heading=part, points=[])),
                     str(action["text"]))  # fmt: skip
    return [s for s in by_part.values() if s.points]


def _summary(
    db: Session, state: dict[str, Any] | None, turns: list[dict[str, Any]]
) -> LessonReviewSummary:
    verdicts = [
        (t.get("assessment") or {}).get("verdict")
        for t in turns
        if (t.get("assessment") or {}).get("verdict")
        in ("correct", "partially_correct", "incorrect")
    ]
    if not state:
        return LessonReviewSummary(mastered=[], to_revisit=[], questions_answered=len(verdicts),
                             correct_answers=verdicts.count("correct"), corrections=[])  # fmt: skip
    units = [u for u in state["units"] if not u.get("independent")]
    mastered = [u["title"] for u in units if u["status"] == "mastered"]
    revisit = [
        u["title"]
        for u in units
        if u["status"] == "needs_review" or (u["status"] != "mastered" and u.get("misconceptions"))
    ]
    open_question = (state.get("pending") or {}).get("question_id")
    labels = {
        r.id: r.label
        for r in db.scalars(
            select(MisconceptionRow).where(
                MisconceptionRow.id.in_(
                    {
                        c["misconception_id"]
                        for c in state.get("corrections", [])
                        if c.get("misconception_id")
                    }  # fmt: skip
                )
            )
        )
    }
    corrections = [
        LessonCorrection(
            part=c["unit_title"],
            question=c["question"],
            your_answer=c["answer"],
            verdict=c["verdict"],
            feedback=c["feedback"],
            misconception=labels.get(c.get("misconception_id") or ""),
            solution=None if c["question_id"] == open_question else (c.get("solution") or None),
        )
        for c in state.get("corrections", [])
        if c.get("verdict") in ("incorrect", "partially_correct")
    ]
    return LessonReviewSummary(
        mastered=mastered,
        to_revisit=revisit,
        questions_answered=len(verdicts),
        correct_answers=verdicts.count("correct"),
        corrections=corrections,
    )


def review(db: Session, session_id: str, student_id: str) -> LessonReview:
    row = owned_session(db, session_id, student_id)
    state_row = db.get(TutorSessionStateRow, session_id)
    state = state_row.state if state_row else None
    messages = list(
        db.scalars(
            select(LessonMessageRow)
            .where(LessonMessageRow.session_id == session_id)
            .order_by(LessonMessageRow.position)
        )
    )
    turn_rows = list(
        db.scalars(select(TutorMessageTurnRow).where(TutorMessageTurnRow.session_id == session_id))
    )
    turns = {t.message_id: t.turn for t in turn_rows}
    ordered_turns = [turns[m.id] for m in messages if m.id in turns]
    titles = {mid: str(t.get("unit_title") or "") for mid, t in turns.items()}
    note = db.get(StudentLessonNoteRow, session_id)
    topic = db.get(TopicRow, row.topic_id)
    last = messages[-1].created_at if messages else row.created_at
    return LessonReview(
        session_id=row.id,
        student_id=row.student_id,
        topic_id=row.topic_id,
        topic_name=topic.name if topic else row.topic_id,
        lesson_id=row.lesson_id,
        title=_title(db, row, state),
        status="completed" if state and state.get("completed") else "in_progress",
        started_at=_utc(row.created_at),
        last_active_at=_utc(last),
        plan=lesson_plan.lesson_plan(state) if state else None,
        notes=notes_from(messages, titles),
        summary=_summary(db, state, ordered_turns),
        transcript=[
            TranscriptLine(role=m.role, text=m.text, input_mode=m.input_mode, at=_utc(m.created_at))
            for m in messages
        ],
        my_notes=note.text if note else "",
        my_notes_updated_at=_utc(note.updated_at) if note else None,
    )


def save_my_notes(db: Session, session_id: str, body: SaveMyNotesRequest) -> MyNotes:
    owned_session(db, session_id, body.student_id)
    note = db.get(StudentLessonNoteRow, session_id)
    now = utcnow()
    if note is None:
        note = StudentLessonNoteRow(session_id=session_id, student_id=body.student_id)
        db.add(note)
    note.text = body.text
    note.updated_at = now
    db.commit()
    return MyNotes(session_id=session_id, text=note.text, updated_at=_utc(now))

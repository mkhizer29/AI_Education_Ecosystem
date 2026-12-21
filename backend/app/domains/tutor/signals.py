"""Teacher-facing learning signals: who is struggling with what, in plain English.

Built only from stored tutor evidence (learning profiles + learning events): no model call, so
every sentence a teacher sees is traceable to recorded answers. Served under the Virtual TA
(`/teacher/...`) and folded into P15 evidence/insights for misconceptions and mastery.
"""

from collections import defaultdict
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.contracts.tutor import (
    ClassLearningSignals,
    StruggleSignal,
    StudentLearningSignal,
)
from app.core.errors import AppError, not_found
from app.db.base import utcnow
from app.db.models import (
    ClassRow,
    EnrollmentRow,
    TopicRow,
    TutorLearningEventRow,
    TutorLearningProfileRow,
    UserRow,
)
from app.domains.learning import mappers
from app.domains.tutor import memory

RECENT_DAYS = 14
MAX_STRUGGLES = 5


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _status(data: dict[str, Any], struggles: list[StruggleSignal]) -> tuple[str, float | None]:
    units = [u for u in data.get("units", {}).values() if u.get("evidence")]
    if not data.get("questions"):
        return "not_started", None
    overall = round(sum(u["mastery"] for u in units) / len(units), 4) if units else None
    unresolved = [m for m in memory.misconceptions(data) if not m.resolved and m.occurrences >= 2]
    if (
        struggles
        or unresolved
        or (overall is not None and overall < 0.5 and data["questions"] >= 4)
    ):
        return "needs_attention", overall
    if units and all(u.get("secure") or u["mastery"] >= 0.85 for u in units):
        return "secure", overall
    return "progressing", overall


def _headline(name: str, status: str, data: dict[str, Any], struggles: list[StruggleSignal]) -> str:
    if status == "not_started":
        return f"{name} hasn't used the AI tutor on this topic yet."
    active = [m for m in memory.misconceptions(data) if not m.resolved]
    weak = [
        c.title
        for c in memory.concepts(data)
        if c.status in ("weak", "developing") and c.evidence_count
    ]
    if status == "needs_attention":
        parts = []
        if active:
            m = active[0]
            parts.append(f'keeps making the mistake "{m.label}" ({m.occurrences}x)')
        if struggles:
            parts.append(struggles[0].message[0].lower() + struggles[0].message[1:].rstrip("."))
        elif weak:
            parts.append(f"is still building confidence in {weak[0]}")
        return f"{name} " + " and ".join(parts[:2]) + "."
    if status == "secure":
        return f"{name} has secured every unit practised so far."
    pace = memory.pace(data).label
    extra = f" Pace: {pace.replace('_', ' ')}." if pace != "unknown" else ""
    focus = f" Next focus: {weak[0]}." if weak else ""
    return f"{name} is progressing ({data['correct']}/{data['questions']} correct).{focus}{extra}"


def class_signals(
    db: Session, class_id: str, topic_id: str, teacher_id: str | None
) -> ClassLearningSignals:
    cls = db.get(ClassRow, class_id)
    if cls is None:
        raise not_found("Class", class_id)
    if db.get(TopicRow, topic_id) is None:
        raise not_found("Topic", topic_id)
    if teacher_id is not None and cls.teacher_id != teacher_id:
        raise AppError(
            400, "bad_request", "This class belongs to a different teacher.", {"class_id": class_id}
        )
    students = list(
        db.scalars(
            select(UserRow)
            .join(EnrollmentRow, EnrollmentRow.student_id == UserRow.id)
            .where(EnrollmentRow.class_id == class_id)
            .order_by(UserRow.display_name, UserRow.id)
        )
    )
    ids = [s.id for s in students]
    profiles = (
        {
            p.student_id: p
            for p in db.scalars(
                select(TutorLearningProfileRow).where(
                    TutorLearningProfileRow.student_id.in_(ids),
                    TutorLearningProfileRow.topic_id == topic_id,
                )
            )
        }
        if ids
        else {}
    )
    since = utcnow() - timedelta(days=RECENT_DAYS)
    events: dict[str, list[TutorLearningEventRow]] = defaultdict(list)
    if ids:
        for e in db.scalars(
            select(TutorLearningEventRow)
            .where(
                TutorLearningEventRow.student_id.in_(ids),
                TutorLearningEventRow.topic_id == topic_id,
                TutorLearningEventRow.kind == "struggle",
            )
            .order_by(TutorLearningEventRow.created_at.desc())
        ):
            if _aware(e.created_at) >= since:
                events[e.student_id].append(e)

    out = []
    for s in students:
        profile = profiles.get(s.id)
        data = {**memory.empty_profile(), **(profile.data if profile else {})}
        struggles = [
            StruggleSignal(
                kind=e.detail.get("kind", "low_confidence"),
                message=e.message or "",
                unit_id=e.unit_id,
                misconception_id=e.misconception_id,
                session_id=e.session_id,
                occurred_at=_aware(e.created_at),
            )
            for e in events[s.id][:MAX_STRUGGLES]
        ]
        status, overall = _status(data, struggles)
        name = s.display_name.split("(")[0].strip()
        out.append(StudentLearningSignal(
            student=mappers.user_summary(s),
            status=status,
            headline=_headline(name, status, data, struggles),
            overall_mastery=overall,
            weak_units=[c for c in memory.concepts(data) if c.status in ("weak", "developing")
                        and c.evidence_count],
            active_misconceptions=[m for m in memory.misconceptions(data) if not m.resolved],
            struggles=struggles,
            pace=memory.pace(data),
            last_active_at=datetime.fromisoformat(data["updated_at"])
            if data.get("updated_at") else None,
        ))  # fmt: skip
    order = {"needs_attention": 0, "progressing": 1, "secure": 2, "not_started": 3}
    out.sort(key=lambda x: (order[x.status], x.student.display_name))
    return ClassLearningSignals(
        class_id=class_id,
        topic_id=topic_id,
        students=out,
        needs_attention_count=sum(x.status == "needs_attention" for x in out),
        generated_at=utcnow(),
    )


def misconception_events(
    db: Session, student_ids: list[str], topic_id: str
) -> list[TutorLearningEventRow]:
    """Tutor-detected misconceptions, newest first (for P15 evidence and class insights)."""
    if not student_ids:
        return []
    return list(
        db.scalars(
            select(TutorLearningEventRow)
            .where(
                TutorLearningEventRow.student_id.in_(student_ids),
                TutorLearningEventRow.topic_id == topic_id,
                TutorLearningEventRow.kind == "misconception",
            )
            .order_by(TutorLearningEventRow.created_at.desc())
        )
    )


def mastery_estimate(db: Session, student_id: str, topic_id: str) -> tuple[float, int] | None:
    profile = memory.find(db, student_id, topic_id)
    if profile is None:
        return None
    units = [u for u in (profile.data or {}).get("units", {}).values() if u.get("evidence")]
    if not units:
        return None
    value = sum(u["mastery"] for u in units) / len(units)
    return round(value, 4), sum(u["evidence"] for u in units)


def active_students(db: Session, student_ids: list[str], topic_id: str) -> int:
    if not student_ids:
        return 0
    rows = db.scalars(
        select(TutorLearningProfileRow).where(
            TutorLearningProfileRow.student_id.in_(student_ids),
            TutorLearningProfileRow.topic_id == topic_id,
        )
    )
    return sum(1 for r in rows if (r.data or {}).get("questions"))

"""Student learning memory: what the tutor remembers about a student on a topic across sessions.

Stored as one JSON profile per (student, topic) plus append-only learning events. The profile
feeds the next session (prior mastery, the teaching style that has helped most, pace) and the
events feed the teacher side (P15 evidence/insights and the Virtual TA learning signals).
"""

from datetime import datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.contracts.tutor import (
    IncorrectAnswerRecord,
    LearningPace,
    MisconceptionRecord,
    StudentLearningMemory,
    StyleEffectiveness,
    TeachingStyleMemory,
    TutorConceptMastery,
)
from app.db.base import new_id, utcnow
from app.db.models import MisconceptionRow, TutorLearningEventRow, TutorLearningProfileRow
from app.domains.tutor import mastery
from app.domains.tutor.engine import Struggle, TurnPlan
from app.domains.tutor.topics.base import TEACHING_STYLES

MAX_INCORRECT = 20
MAX_EXAMPLES = 3
PACE_SAMPLES = 30


def empty_profile() -> dict[str, Any]:
    return {
        "units": {}, "misconceptions": {}, "incorrect": [], "pace": [],
        "styles": {}, "chosen_style": None, "personality": None,
        "questions": 0, "correct": 0, "hints": 0, "alternatives": 0, "sessions": 0,
        "updated_at": None,
    }  # fmt: skip


def find(db: Session, student_id: str, topic_id: str) -> TutorLearningProfileRow | None:
    return db.scalar(
        select(TutorLearningProfileRow).where(
            TutorLearningProfileRow.student_id == student_id,
            TutorLearningProfileRow.topic_id == topic_id,
        )
    )


def load(db: Session, student_id: str, topic_id: str) -> TutorLearningProfileRow:
    row = find(db, student_id, topic_id)
    if row is None:
        row = TutorLearningProfileRow(
            id=new_id("tlp"), student_id=student_id, topic_id=topic_id, data=empty_profile()
        )
        db.add(row)
    return row


def prior_mastery(data: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return data.get("units", {})


def inferred_style(data: dict[str, Any]) -> str | None:
    best, best_score = None, 0.0
    for style, stats in data.get("styles", {}).items():
        if stats.get("helped", 0) and style in TEACHING_STYLES:
            score = stats["helped"] / max(stats.get("used", 1), 1) + 0.01 * stats["helped"]
            if score > best_score:
                best, best_score = style, score
    return best


def _misconception_info(db: Session, ids: set[str]) -> dict[str, MisconceptionRow]:
    if not ids:
        return {}
    rows = db.scalars(select(MisconceptionRow).where(MisconceptionRow.id.in_(ids))).all()
    return {r.id: r for r in rows}


def start_session(data: dict[str, Any], preferences: dict[str, Any]) -> dict[str, Any]:
    data = {**empty_profile(), **data}
    data["sessions"] += 1
    if preferences.get("teaching_style"):
        data["chosen_style"] = preferences["teaching_style"]
    data["personality"] = preferences.get("personality")
    return data


def apply_turn(
    db: Session,
    data: dict[str, Any],
    state: dict[str, Any],
    plan: TurnPlan,
    *,
    student_id: str,
    topic_id: str,
    session_id: str,
    now: datetime,
) -> dict[str, Any]:
    """Fold one turn into the profile and append its learning events. Returns the new profile."""
    data = {**empty_profile(), **data}
    units = {u["unit_id"]: u for u in state["units"]}
    info = _misconception_info(
        db,
        {e["misconception_id"] for e in plan.events if e.get("misconception_id")}
        | {s.misconception_id for s in plan.struggles if s.misconception_id},
    )
    stamp = now.isoformat()

    for e in plan.events:
        unit = units.get(e.get("unit_id") or "")
        kind = e["kind"]
        if kind == "answer":
            data["questions"] += 1
            if e["verdict"] == "correct":
                data["correct"] += 1
                concept = unit.get("concept_id") if unit else None
                for mid, rec in data["misconceptions"].items():
                    if rec.get("concept_id") == concept or mid in (unit or {}).get(
                        "misconception_ids", []
                    ):
                        rec["correct_since"] = rec.get("correct_since", 0) + 1
            else:
                data["incorrect"].append({
                    "unit_id": e["unit_id"], "question": e["detail"]["question"],
                    "student_answer": e["detail"]["answer"], "verdict": e["verdict"],
                    "misconception_id": e.get("misconception_id"),
                    "diagnosis": e["detail"].get("diagnosis"), "answered_at": stamp,
                })  # fmt: skip
                data["incorrect"] = data["incorrect"][-MAX_INCORRECT:]
            if e["verdict"] == "correct":
                data["pace"].append(
                    {"seconds": e.get("value") or 0.0, "attempts": e["detail"].get("attempt", 1)}
                )
                data["pace"] = data["pace"][-PACE_SAMPLES:]
        elif kind == "misconception":
            mid = e["misconception_id"]
            row = info.get(mid)
            rec = data["misconceptions"].setdefault(mid, {
                "label": row.label if row else mid, "concept_id": row.concept_id if row else None,
                "count": 0, "examples": [], "correct_since": 0,
            })  # fmt: skip
            rec["count"] += 1
            rec["last_seen"] = stamp
            rec["correct_since"] = 0
            rec["examples"] = (rec["examples"] + [e["detail"]["answer"]])[-MAX_EXAMPLES:]
        elif kind == "hint":
            data["hints"] += 1
        elif kind == "alternative_request":
            data["alternatives"] += 1
        elif kind == "reteach":
            style = e["detail"]["style"]
            data["styles"].setdefault(style, {"used": 0, "helped": 0})["used"] += 1
        elif kind == "style_helped":
            style = e["detail"]["style"]
            stats = data["styles"].setdefault(style, {"used": 1, "helped": 0})
            stats["helped"] += 1
        db.add(_event_row(e, unit, student_id, topic_id, session_id, now))

    if plan.move == "reteach":
        style = state["strategy"]
        data["styles"].setdefault(style, {"used": 0, "helped": 0})["used"] += 1
    for s in plan.struggles:
        db.add(_struggle_row(s, units.get(_unit_of(state)), student_id, topic_id, session_id, now))

    for unit_id, unit in units.items():
        prev = data["units"].get(unit_id, {})
        evidence = prev.get("evidence", 0) + sum(
            1 for e in plan.events if e["kind"] == "answer" and e.get("unit_id") == unit_id
        )
        data["units"][unit_id] = {
            "mastery": unit["mastery"],
            "evidence": evidence,
            "title": unit["title"],
            "concept_id": unit["concept_id"],
            "secure": unit["status"] == "mastered",
        }
    data["updated_at"] = stamp
    return data


def _unit_of(state: dict[str, Any]) -> str:
    return state["units"][state["unit_index"]]["unit_id"]


def _event_row(
    e: dict[str, Any],
    unit: dict[str, Any] | None,
    student_id: str,
    topic_id: str,
    session_id: str,
    now: datetime,
) -> TutorLearningEventRow:
    return TutorLearningEventRow(
        id=new_id("tle"), student_id=student_id, topic_id=topic_id, session_id=session_id,
        kind=e["kind"], unit_id=e.get("unit_id"),
        concept_id=unit.get("concept_id") if unit else None,
        misconception_id=e.get("misconception_id"), verdict=e.get("verdict"),
        value=e.get("value"), message=None, detail=e.get("detail") or {}, created_at=now,
    )  # fmt: skip


def _struggle_row(
    s: Struggle,
    unit: dict[str, Any] | None,
    student_id: str,
    topic_id: str,
    session_id: str,
    now: datetime,
) -> TutorLearningEventRow:
    return TutorLearningEventRow(
        id=new_id("tle"), student_id=student_id, topic_id=topic_id, session_id=session_id,
        kind="struggle", unit_id=unit["unit_id"] if unit else None,
        concept_id=unit.get("concept_id") if unit else None,
        misconception_id=s.misconception_id, verdict=None, value=None, message=s.message,
        detail={"kind": s.kind}, created_at=now,
    )  # fmt: skip


# --- Read models -------------------------------------------------------------------------------
def pace(data: dict[str, Any]) -> LearningPace:
    samples = data.get("pace", [])
    if not samples:
        return LearningPace(label="unknown", questions_answered=data.get("questions", 0))
    secs = sum(s["seconds"] for s in samples) / len(samples)
    attempts = sum(s["attempts"] for s in samples) / len(samples)
    label = (
        "quick"
        if secs <= 30 and attempts <= 1.3
        else "needs_more_time"
        if secs >= 90 or attempts >= 2.2
        else "steady"
    )
    if len(samples) < 2:
        label = "unknown"
    return LearningPace(
        label=label,
        avg_response_seconds=round(secs, 1),
        avg_attempts_per_question=round(attempts, 2),
        questions_answered=data.get("questions", 0),
    )


def concepts(
    data: dict[str, Any], unit_order: list[dict[str, Any]] | None = None
) -> list[TutorConceptMastery]:
    units = data.get("units", {})
    order = [u["unit_id"] for u in unit_order] if unit_order else list(units)
    out = []
    for unit_id in order:
        u = units.get(unit_id)
        if not u:
            continue
        out.append(TutorConceptMastery(
            unit_id=unit_id, title=u["title"], concept_id=u.get("concept_id"),
            mastery=u["mastery"], evidence_count=u.get("evidence", 0),
            status="secure" if u.get("secure") else mastery.status(u["mastery"],
                                                                   u.get("evidence", 0)),
        ))  # fmt: skip
    return out


def misconceptions(data: dict[str, Any]) -> list[MisconceptionRecord]:
    out = [
        MisconceptionRecord(
            misconception_id=mid,
            label=r["label"],
            concept_id=r.get("concept_id"),
            occurrences=r["count"],
            last_seen_at=datetime.fromisoformat(r["last_seen"]),
            resolved=r.get("correct_since", 0) >= 2,
            examples=r.get("examples", []),
        )  # fmt: skip
        for mid, r in data.get("misconceptions", {}).items()
        if r.get("count")
    ]
    return sorted(out, key=lambda m: (m.resolved, -m.occurrences))


def to_contract(student_id: str, topic_id: str, data: dict[str, Any]) -> StudentLearningMemory:
    data = {**empty_profile(), **data}
    cm = concepts(data)
    styles = data.get("styles", {})
    return StudentLearningMemory(
        student_id=student_id,
        topic_id=topic_id,
        concepts=cm,
        weak_unit_ids=[
            c.unit_id for c in cm if c.status in ("weak", "developing") and c.evidence_count
        ],
        misconceptions=misconceptions(data),
        recent_incorrect_answers=[
            IncorrectAnswerRecord(**{**r, "answered_at": datetime.fromisoformat(r["answered_at"])})
            for r in reversed(data.get("incorrect", []))
        ],
        pace=pace(data),
        teaching_style=TeachingStyleMemory(
            chosen=data.get("chosen_style"),
            inferred=inferred_style(data),
            effectiveness=[
                StyleEffectiveness(
                    teaching_style=s, times_used=v.get("used", 0), times_helped=v.get("helped", 0)
                )
                for s, v in styles.items()
                if s in TEACHING_STYLES
            ],
            personality=data.get("personality"),
        ),
        questions_answered=data["questions"],
        correct_answers=data["correct"],
        hints_used=data["hints"],
        alternative_explanations_requested=data["alternatives"],
        sessions_count=data["sessions"],
        updated_at=datetime.fromisoformat(data["updated_at"]) if data.get("updated_at") else None,
    )


def summary_for_model(data: dict[str, Any]) -> str | None:
    """Short profile line for the model's context (no raw answers)."""
    parts = []
    weak = [
        c.title for c in concepts(data) if c.status in ("weak", "developing") and c.evidence_count
    ]
    if weak:
        parts.append("Weaker areas: " + ", ".join(weak[:3]) + ".")
    active = [m.label for m in misconceptions(data) if not m.resolved][:2]
    if active:
        parts.append("Recent mistakes: " + "; ".join(active) + ".")
    style = inferred_style(data)
    if style:
        parts.append(f"Explanations in the '{style}' style have helped before.")
    return " ".join(parts) or None


def now_utc() -> datetime:
    return utcnow()

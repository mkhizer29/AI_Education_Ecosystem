"""The lesson plan as the student (and the model) sees it, derived from the engine's state.

The engine already runs the lesson as a state machine (engine.py): INTRO -> per part EXPLAIN ->
DEMONSTRATE -> ASK/WAIT -> EVALUATE -> REMEDIATE_OR_ADVANCE -> ... -> RECAP. This module reads
that state back as a plan:

* `meta(...)`: what is fixed when the lesson opens (objectives, which plan was used and, if a
  planned lesson couldn't be used, why), stored in the session state;
* `lesson_plan(state)`: every part with its explain / demonstrate / check phases marked done,
  current, upcoming or skipped, and where the lesson resumes;
* `digest(state)`: a short "lesson so far" for the language model, so a long lesson keeps its
  context (what was mastered, which mistakes recurred) even when only the last few messages are
  sent.
"""

from collections.abc import Callable
from typing import Any

from app.contracts.curriculum import TopicDetail

MAX_DIGEST_CHARS = 700


def meta(
    topic: TopicDetail,
    lesson_objective_ids: list[str] | None,
    units: list[Any],
    *,
    source: str,
    fallback_reason: str | None,
    objective_id: str | None,
) -> dict[str, Any]:
    """Fixed at the start of the lesson; stored as `state["plan_meta"]`."""
    by_id = {o.objective_id: o.description for o in topic.objectives}
    ids = [i for i in (lesson_objective_ids or list(by_id)) if i in by_id]
    if objective_id and objective_id not in ids and objective_id in by_id:
        ids.insert(0, objective_id)
    return {
        "objectives": [
            {"objective_id": i, "description": by_id[i], "focus": i == objective_id} for i in ids
        ],
        "objective_id": objective_id,
        "source": source,
        "fallback_reason": fallback_reason,
        "goals": {u.unit_id: u.goal for u in units if getattr(u, "goal", None)},
    }


def _phase_statuses(unit: dict[str, Any], status: str, waiting: bool) -> list[dict[str, str]]:
    if status == "done":
        demo = "done" if unit.get("examples_shown", 0) > 0 else "skipped"
        phases = {"explain": "done", "demonstrate": demo, "check": "done"}
    else:
        if unit.get("independent") or unit.get("demo_skipped"):
            demo = "skipped"
        else:
            demo = "done" if unit.get("examples_shown", 0) > 0 else "upcoming"
        explain = "done" if unit.get("taught") else "upcoming"
        check = "current" if waiting else "upcoming"
        phases = {"explain": explain, "demonstrate": demo, "check": check}
        if status == "current" and "current" not in phases.values():
            for name in ("explain", "demonstrate", "check"):
                if phases[name] == "upcoming":
                    phases[name] = "current"
                    break
        if unit.get("independent"):
            phases["explain"] = "done" if unit.get("taught") else phases["explain"]
    if unit.get("independent"):  # on your own: no explanation or example, just the check
        phases = {"check": phases["check"]}
    return [{"phase": name, "status": value} for name, value in phases.items()]


def lesson_plan(state: dict[str, Any]) -> dict[str, Any]:
    """The plan and the student's place in it (a `LessonPlan`)."""
    info = state.get("plan_meta") or {}
    goals = info.get("goals") or {}
    units = state["units"]
    index = state["unit_index"]
    completed = bool(state.get("completed"))
    waiting = bool(state.get("pending"))
    steps: list[dict[str, Any]] = [
        {"kind": "intro", "title": "Welcome and today's plan", "status": "done"}
    ]
    for i, unit in enumerate(units):
        status = "done" if completed or i < index else "current" if i == index else "upcoming"
        steps.append(
            {
                "kind": "practice" if unit.get("independent") else "concept",
                "unit_id": unit["unit_id"],
                "title": unit["title"],
                "goal": goals.get(unit["unit_id"]),
                "status": status,
                "phases": _phase_statuses(unit, status, waiting and i == index),
            }
        )
    steps.append({"kind": "recap", "title": "Recap", "status": "done" if completed else "upcoming"})
    return {
        "objectives": info.get("objectives") or [],
        # Lessons saved before plans were recorded: a stored blueprint knows its own source.
        "source": info.get("source")
        or (state.get("blueprint") or {}).get("source")
        or "topic_pack",
        "fallback_reason": info.get("fallback_reason"),
        "steps": steps,
        "resume_at": resume_at(state),
    }


def resume_at(state: dict[str, Any]) -> str:
    units = state["units"]
    if state.get("completed"):
        return "Lesson complete. Review your notes, or ask about anything."
    unit = units[state["unit_index"]]
    where = f"Part {state['unit_index'] + 1} of {len(units)}, {unit['title']}"
    pending = state.get("pending")
    if pending:
        prompt = str(pending.get("prompt") or "").split("\n")[0].strip()
        if len(prompt) > 90:
            prompt = prompt[:87].rsplit(" ", 1)[0] + "..."
        return f"{where}: your answer to “{prompt}”"
    return f"{where}: carrying on with the explanation"


def digest(state: dict[str, Any], label: Callable[[str], str]) -> str:
    """The lesson so far, in a few lines for the model (`label` names a misconception)."""
    units = state["units"]
    last = len(units) - 1 if state.get("completed") else state["unit_index"]
    parts = []
    for i, unit in enumerate(units[: last + 1]):
        status = {
            "mastered": "mastered",
            "needs_review": "needs review",
            "in_progress": "in progress",
        }.get(unit["status"], "not started")
        line = f"part {i + 1} '{unit['title']}': {status}"
        if unit.get("asked"):
            line += f", {unit.get('correct', 0)} of {unit['asked']} answers right"
        mistakes = unit.get("misconceptions") or {}
        if mistakes:
            line += "; mistakes: " + ", ".join(
                f"{label(m)}" + (f" (x{n})" if n > 1 else "") for m, n in mistakes.items()
            )
        parts.append(line)
    text = f"Lesson so far (turn {state.get('turn', 0)}): " + "; ".join(parts) + "."
    if state.get("reteach_style"):
        text += f" Re-explained in the {str(state['reteach_style']).replace('_', ' ')} style."
    if len(text) > MAX_DIGEST_CHARS:
        text = text[: MAX_DIGEST_CHARS - 3].rsplit(" ", 1)[0] + "..."
    return text

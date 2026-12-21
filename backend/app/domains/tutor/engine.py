"""The teaching engine: decides what happens next. Deterministic, testable, no I/O.

Explicit lesson states (reported on every turn as `lesson_state` / `lesson_states`):

  INTRO -> EXPLAIN -> DEMONSTRATE -> ASK -> WAIT_FOR_ANSWER -> EVALUATE -> REMEDIATE_OR_ADVANCE
  -> ... -> (independent practice) -> RECAP

The tutor leads: Start Lesson runs INTRO..WAIT_FOR_ANSWER in one turn (welcome and story,
explain the first idea on the board, work an example, ask a check question) and then STOPS. Only a
student message (an answer, an interruption) or a deliberate skip moves the lesson on; nothing is
advanced by timers. State lives in the session row, so a refresh resumes the same question.

Per unit:
  explain         ONE idea in the current teaching style
  demonstrate     a worked example (skipped for independent practice)
  ask / wait      a check question, then stop
  evaluate        assess the answer -> remediate or advance:
      correct            mastery up (knowledge tracing); mastered -> next unit, else one more
      partially correct  say what is right, ask for the missing part (same question)
      incorrect          diagnose the misconception -> targeted feedback -> hint 1 -> hint 2
                         -> worked step + easier fresh question; repeated trouble is flagged
      hint / don't know  climb the three-level hint ladder
      explain again      switch to an untried teaching style, then re-ask
      side question      answer it briefly, then re-ask

The engine never writes prose about the maths itself beyond the topic pack's checked content;
the language model only phrases the in-character reaction (see compose.py).
"""

from dataclasses import dataclass, field
from datetime import datetime
from random import Random
from typing import Any

from app.db.base import new_id
from app.domains.tutor import intent as intents
from app.domains.tutor import mastery
from app.domains.tutor.topics.base import (
    TEACHING_STYLES,
    Assessment,
    Explanation,
    QuestionSpec,
    TopicPack,
)

MAX_QUESTIONS_PER_UNIT = 5
MAX_ATTEMPTS_BEFORE_WORKED = 3  # wrong answers on one question before the worked step
PACE_WINDOW = 10
MAX_CORRECTIONS = 20  # kept per session for the revision notes


@dataclass
class Struggle:
    kind: str
    message: str
    misconception_id: str | None = None


@dataclass
class TurnPlan:
    """What the composer must say and show for this turn."""

    move: str
    stage: str
    intent: str | None = None
    assessment: Assessment | None = None
    response_seconds: float | None = None
    explain_unit: str | None = None  # explore / reteach: unit explained in `strategy`
    worked: bool = False  # show the worked example of `demo` (or of the pending question)
    demo: QuestionSpec | None = None
    demo_block: Explanation | None = None  # a worked example given as an explanation
    skipped: QuestionSpec | None = None  # question the student skipped (its solution is shown)
    intro: bool = False  # welcome + hook story before the first explanation
    remediation: Explanation | None = None  # re-teaching for a known mistake
    hint_level: int = 0
    ask: bool = False  # (re-)ask the pending question at the end of the turn
    new_question: bool = False
    clear_board: bool = False
    advanced_from: str | None = None  # unit just mastered
    completed: bool = False
    situation: str = "intro"  # personality line key
    resume: bool = False  # carry on with the interrupted turn after this one (FYP-21)
    about: str | None = None  # the board item the student marked to ask about (FYP-25)
    struggles: list[Struggle] = field(default_factory=list)
    events: list[dict[str, Any]] = field(default_factory=list)  # learning events to record


# --- State -------------------------------------------------------------------------------------
def new_state(
    pack: TopicPack,
    *,
    topic_id: str,
    student_name: str,
    preferences: dict[str, Any],
    custom_clean: str | None,
    custom_adjusted: bool,
    prior_mastery: dict[str, dict[str, Any]],
    focus_misconception_id: str | None,
    chosen_style: str | None,
    inferred_style: str | None,
) -> dict[str, Any]:
    units = []
    for u in pack.units():
        prior = prior_mastery.get(u.unit_id, {})
        p = float(prior.get("mastery", mastery.P_INIT))
        units.append({
            "unit_id": u.unit_id, "title": u.title, "concept_id": u.concept_id,
            "misconception_ids": u.misconception_ids, "mastery": p,
            "status": "mastered" if prior.get("secure") or p >= mastery.MASTERED
            else "not_started",
            "asked": 0, "correct": 0, "alt_requests": 0, "strategies_tried": [],
            "misconceptions": {}, "independent": u.independent, "examples_shown": 0,
        })  # fmt: skip
        # Secure from an earlier lesson: still taught in this one, as a quick review.
        units[-1]["review"] = units[-1]["status"] == "mastered"
    start = _first_unit(units, focus_misconception_id)
    style = preferences.get("teaching_style") or chosen_style or inferred_style or "step_by_step"
    return {
        "version": 1,
        "topic_id": topic_id,
        "student_name": student_name,
        "prefs": preferences,
        "custom_clean": custom_clean,
        "custom_adjusted": custom_adjusted,
        "focus_misconception_id": focus_misconception_id,
        "units": units,
        "unit_index": start,
        "stage": "explore",
        "phase": "teaching",
        "strategy": style,
        "pending": None,
        "turn": 0,
        "streak": 0,
        "pace": [],  # [{"seconds": float, "attempts": int}]
        "reteach_style": None,  # style of the last re-explanation (credited if it helps)
        "completed": False,
    }


def _first_unit(units: list[dict[str, Any]], focus: str | None) -> int:
    """Where a new lesson starts: the unit behind a misconception the teacher asked to focus on,
    otherwise the beginning. A lesson the student opens is always introduced and taught; units
    they already mastered stay mastered, so one right answer moves them on (a quick review)
    instead of the whole lesson being skipped and its board and diagrams never drawn."""
    if focus:
        for i, u in enumerate(units):
            if focus in u["misconception_ids"]:
                return i
    return 0


def current_unit(state: dict[str, Any]) -> dict[str, Any]:
    return state["units"][state["unit_index"]]


def pace_label(state: dict[str, Any]) -> str:
    prefs_pace = state["prefs"].get("pace", "auto")
    if prefs_pace == "slower":
        return "needs_more_time"
    if prefs_pace == "faster":
        return "quick"
    samples = state["pace"][-PACE_WINDOW:]
    if len(samples) < 2:
        return "unknown"
    secs = sum(s["seconds"] for s in samples) / len(samples)
    attempts = sum(s["attempts"] for s in samples) / len(samples)
    if secs <= 30 and attempts <= 1.3:
        return "quick"
    if secs >= 90 or attempts >= 2.2:
        return "needs_more_time"
    return "steady"


def _difficulty(state: dict[str, Any]) -> str:
    p = current_unit(state)["mastery"]
    level = 0 if p < 0.45 else 1 if p < 0.7 else 2
    pace = pace_label(state)
    if pace == "quick":
        level += 1
    elif pace == "needs_more_time":
        level -= 1
    return ("easy", "medium", "hard")[max(0, min(2, level))]


def _rng(state: dict[str, Any], session_id: str, salt: str = "") -> Random:
    return Random(f"{session_id}:{state['turn']}:{salt}")


def _styles(pack: TopicPack | None, unit_id: str) -> list[str]:
    """Teaching styles that really say something different for this unit."""
    styles_for = getattr(pack, "styles_for", None)
    styles = list(styles_for(unit_id)) if callable(styles_for) else list(TEACHING_STYLES)
    return styles or list(TEACHING_STYLES)


def _next_style(
    state: dict[str, Any], pack: TopicPack | None = None, requested: str | None = None
) -> str:
    """The next re-explanation style: what the student asked for ("show me a picture"), else one
    not tried yet in this unit, so nobody hears the same explanation twice in a row."""
    unit = current_unit(state)
    available = _styles(pack, unit["unit_id"])
    if requested and requested in available:
        return requested  # they asked for it by name, even if it is the style in use
    tried = set(unit["strategies_tried"]) | {state["strategy"]}
    preferred = state["prefs"].get("teaching_style")
    for style in [preferred, *available]:
        if style in available and style not in tried:
            return style
    unit["strategies_tried"] = []
    return next((s for s in available if s != state["strategy"]), available[0])


def _ask_new(
    state: dict[str, Any], pack: TopicPack, session_id: str, now: datetime, difficulty: str
) -> None:
    unit = current_unit(state)
    last = unit.get("last_prompt")
    question_at = getattr(pack, "question_at", None)
    visual_question = getattr(pack, "visual_question", None)
    visual = None
    if state["strategy"] == "visual" and callable(visual_question):
        visual = visual_question(unit["unit_id"], difficulty, _rng(state, session_id, "visual"))
        if visual is not None and visual.prompt == last:
            visual = None
    if visual is not None:  # taught with a picture: answer on the picture
        q = visual
    elif callable(question_at):  # authored lessons ask their questions in order
        q = question_at(unit["unit_id"], unit["asked"], difficulty, last)
    else:
        for attempt in range(6):  # never ask the question the student just answered
            q = pack.make_question(
                unit["unit_id"],
                difficulty,
                _rng(state, session_id, f"q{attempt}"),
                state["focus_misconception_id"],
            )
            if q.prompt != last:
                break
    unit["last_prompt"] = q.prompt
    unit["asked"] += 1
    state["pending"] = {
        **q.to_dict(),
        "question_id": new_id("tq"),
        "attempt": 1,
        "hint_level": 0,
        "asked_at": now.isoformat(),
        "misconceptions_seen": [],
    }
    state["stage"] = "try_it"
    state["phase"] = "awaiting_answer"


def pending_question(state: dict[str, Any]) -> QuestionSpec | None:
    p = state.get("pending")
    if not p:
        return None
    spec_fields = QuestionSpec.__dataclass_fields__
    return QuestionSpec.from_dict({k: v for k, v in p.items() if k in spec_fields})


# --- Turns -------------------------------------------------------------------------------------
LESSON_STATES = (
    "INTRO",
    "EXPLAIN",
    "DEMONSTRATE",
    "ASK",
    "WAIT_FOR_ANSWER",
    "EVALUATE",
    "REMEDIATE_OR_ADVANCE",
    "RECAP",
)
_REMEDIATE_OR_ADVANCE = {
    "targeted_feedback", "hint", "reteach", "worked_step", "praise_advance", "praise_practice",
    "clarify", "example", "skip",
}  # fmt: skip


def lesson_states(plan: TurnPlan) -> list[str]:
    """The lesson states this turn passes through, in order (last one = where it stops)."""
    states: list[str] = []
    if plan.assessment is not None:
        states.append("EVALUATE")
    if plan.move in _REMEDIATE_OR_ADVANCE and (plan.assessment or plan.intent):
        states.append("REMEDIATE_OR_ADVANCE")
    if plan.intro:
        states.append("INTRO")
    if plan.explain_unit:
        states.append("EXPLAIN")
    if plan.remediation is not None:
        states.append("EXPLAIN")
    if plan.worked or plan.demo_block is not None:
        states.append("DEMONSTRATE")
    if plan.completed:
        states.append("RECAP")
    elif plan.ask:
        states += ["ASK", "WAIT_FOR_ANSWER"]
    return states or ["WAIT_FOR_ANSWER"]


def _demo_for(
    state: dict[str, Any], pack: TopicPack, session_id: str, unit: dict[str, Any]
) -> tuple[Explanation | None, QuestionSpec | None]:
    """A worked example for the unit: the pack's authored example, else a generated one."""
    example = getattr(pack, "example", None)
    if callable(example):
        block = example(unit["unit_id"], unit.get("examples_shown", 0))
        unit["examples_shown"] = unit.get("examples_shown", 0) + 1
        if block is not None:
            return block, None
    demo = pack.make_question(
        unit["unit_id"],
        "easy" if unit["mastery"] < 0.5 else "medium",
        _rng(state, session_id, f"demo{unit.get('examples_shown', 0)}"),
        None,
    )
    unit["examples_shown"] = unit.get("examples_shown", 0) + 1
    return None, demo


def _teach_unit(
    state: dict[str, Any], pack: TopicPack, session_id: str, now: datetime, plan: TurnPlan
) -> TurnPlan:
    """EXPLAIN -> DEMONSTRATE (unless independent practice) -> ASK -> WAIT_FOR_ANSWER."""
    unit = current_unit(state)
    unit["status"] = "in_progress"
    unit["review"] = False
    unit["strategies_tried"].append(state["strategy"])
    plan.explain_unit = unit["unit_id"]
    unit["taught"] = True  # for the lesson plan: this part has been explained
    if not unit.get("independent") and state["prefs"].get("pace") != "faster":
        plan.demo_block, plan.demo = _demo_for(state, pack, session_id, unit)
        plan.worked = plan.demo is not None
    else:
        unit["demo_skipped"] = True  # practice on its own, or the student asked to go faster
    _ask_new(state, pack, session_id, now, _difficulty(state))
    plan.ask = plan.new_question = True
    plan.clear_board = True
    return plan


def opening(state: dict[str, Any], pack: TopicPack, session_id: str, now: datetime) -> TurnPlan:
    """Start Lesson: the tutor teaches straight away and stops at the first question."""
    plan = TurnPlan(move="introduce", stage="explore", situation="greeting",
                    intro=callable(getattr(pack, "intro", None)))  # fmt: skip
    return _teach_unit(state, pack, session_id, now, plan)


# Through an answer widget these still mean what they say; anything else typed there is an answer.
_WIDGET_REQUESTS = {"ask_hint", "dont_know", "ask_alternative", "skip", "wait"}


def step(
    state: dict[str, Any],
    pack: TopicPack,
    session_id: str,
    text: str,
    now: datetime,
    *,
    answering: bool = False,
    interrupted_before_question: bool = False,
    about: str | None = None,
    board_unclear: bool = False,
) -> TurnPlan:
    """One student message. `answering` = submitted through the pending question's answer widget,
    so the text is the answer even if it looks like something else ("Cells don't move on").
    `interrupted_before_question` = the student cut in while the tutor was still explaining, before
    it had asked its question (FYP-21). `about` = a board item the student marked to ask about
    ("Explain this" on a circled line): the message is a question about it (FYP-25).
    `board_unclear` = the student marked the board but it isn't clear what: ask, never guess."""
    state["turn"] += 1
    pending = state.get("pending")
    if board_unclear and not answering and not state.get("completed"):
        plan = TurnPlan(move="clarify", stage=state["stage"], situation="board_unclear")
        plan.resume, plan.intent = interrupted_before_question, "ask_question"
        return plan
    fmt = pending["answer_format"] if pending else None
    variables = (pending or {}).get("variables") or ["x", "y"]
    if interrupted_before_question and pending and not answering and not state.get("completed"):
        plan = _interruption(state, text, variables, about)
        if plan is not None:
            plan.about = about
            return plan
    intent = intents.classify(text, fmt, variables, (pending or {}).get("choices") or [])
    if answering and pending and (fmt == "choice" or intent not in _WIDGET_REQUESTS):
        intent = "answer"
    elif about and not answering:
        intent = "ask_question"  # "Explain this" on a marked board item asks about the item

    if state.get("completed"):
        plan = TurnPlan(
            move="answer_question" if intent == "ask_question" else "complete",
            stage="recap",
            situation="question" if intent == "ask_question" else "complete",
            completed=True,
        )
    elif pending:
        plan = _with_pending(state, pack, session_id, text, intent, now)
    else:
        plan = _without_pending(state, pack, session_id, text, intent, now)
    plan.intent = intent
    plan.about = about if intent == "ask_question" else None
    return plan


# Cut-ins that don't change where the lesson is: answer or acknowledge, then carry on.
_RESUMABLE = {"ask_question", "other", "ready", "greeting", "slow_down", "speed_up", "wait"}


def _interruption(
    state: dict[str, Any], text: str, variables: list[str], about: str | None = None
) -> TurnPlan | None:
    """The student cut in mid-explanation, before hearing the question. Nothing they say is
    marked as an answer to a question they haven't heard. A side question, a comment or a pace
    change is dealt with briefly and the interrupted turn carries on from where it was cut
    (`resume`); anything that changes the lesson ("explain it differently", "skip") is handled
    the usual way (returns None) and the old turn is not resumed."""
    intent = intents.classify(text, None, variables, [])
    if about or (intent == "wait" and intents.asks_something(text)):
        intent = "ask_question"  # "wait, what is DNA?" or a marked board item: a question
    if intent == "dont_know":  # "I don't get it" while it's still being explained
        intent = "ask_alternative"
    if intent not in _RESUMABLE:
        return None
    if intent == "slow_down":
        state["prefs"]["pace"] = "slower"
    elif intent == "speed_up":
        state["prefs"]["pace"] = "faster"
    if intent in ("ask_question", "other"):
        plan = TurnPlan(move="answer_question", stage=state["stage"], situation="question")
    else:
        situation = {"slow_down": "slow", "speed_up": "fast", "wait": "wait"}.get(intent, "resume")
        plan = TurnPlan(move="resume", stage=state["stage"], situation=situation)
    plan.ask, plan.resume, plan.intent = False, True, intent
    plan.events.append({"kind": "interruption", "unit_id": current_unit(state)["unit_id"],
                        "detail": {"intent": intent, "text": text[:300]}})  # fmt: skip
    return plan


def _without_pending(
    state: dict[str, Any],
    pack: TopicPack,
    session_id: str,
    text: str,
    intent: str,
    now: datetime,
) -> TurnPlan:
    unit = current_unit(state)
    if intent == "ask_alternative":
        unit["alt_requests"] += 1
        state["strategy"] = _next_style(state, pack, intents.requested_style(text))
        unit["strategies_tried"].append(state["strategy"])
        state["reteach_style"] = state["strategy"]
        plan = TurnPlan(
            move="reteach", stage="explore", explain_unit=unit["unit_id"], situation="reteach"
        )
        plan.events.append({"kind": "alternative_request", "unit_id": unit["unit_id"]})
        _alt_struggle(unit, plan)
        return plan
    if intent == "ask_question":
        return TurnPlan(move="answer_question", stage="explore", situation="question")
    if intent == "wait":
        return TurnPlan(move="pause", stage="explore", situation="slow")
    if intent == "slow_down":
        state["prefs"]["pace"] = "slower"
    skip_worked = intent == "speed_up" or (pace_label(state) == "quick" and unit["mastery"] >= 0.6)
    if intent == "speed_up":
        state["prefs"]["pace"] = "faster"
    demo = None
    if not skip_worked:
        demo = pack.make_question(
            unit["unit_id"],
            "easy" if unit["mastery"] < 0.5 else "medium",
            _rng(state, session_id, "demo"),
            None,
        )
    _ask_new(state, pack, session_id, now, _difficulty(state))
    situation = {"slow_down": "slow", "speed_up": "fast", "dont_know": "dont_know"}.get(
        intent, "example" if demo else "practice"
    )
    return TurnPlan(
        move="teach",
        stage="worked_example" if demo else "try_it",
        worked=bool(demo),
        demo=demo,
        ask=True,
        new_question=True,
        clear_board=True,
        situation=situation,
    )


def _alt_struggle(unit: dict[str, Any], plan: TurnPlan) -> None:
    if unit["alt_requests"] == 2:
        plan.struggles.append(
            Struggle(
                "many_alternative_requests",
                f"Asked for '{unit['title']}' to be explained differently {unit['alt_requests']} "
                "times.",
            )
        )


def _with_pending(
    state: dict[str, Any],
    pack: TopicPack,
    session_id: str,
    text: str,
    intent: str,
    now: datetime,
) -> TurnPlan:
    pending = state["pending"]
    unit = current_unit(state)

    if intent == "answer":
        return _answer(state, pack, session_id, text, now)
    if intent in ("ask_hint", "dont_know"):
        if pending["hint_level"] >= 3:
            return _worked_and_fresh(state, pack, session_id, now, reason=intent)
        pending["hint_level"] += 1
        plan = TurnPlan(
            move="hint",
            stage="try_it",
            hint_level=pending["hint_level"],
            ask=True,
            situation="dont_know" if intent == "dont_know" else "hint",
        )
        plan.events.append(
            {"kind": "hint", "unit_id": unit["unit_id"], "value": pending["hint_level"]}
        )
        return plan
    if intent == "ask_alternative":
        unit["alt_requests"] += 1
        state["strategy"] = _next_style(state, pack, intents.requested_style(text))
        unit["strategies_tried"].append(state["strategy"])
        state["reteach_style"] = state["strategy"]
        plan = TurnPlan(
            move="reteach",
            stage="explore",
            explain_unit=unit["unit_id"],
            ask=True,
            situation="reteach",
        )
        plan.events.append({"kind": "alternative_request", "unit_id": unit["unit_id"]})
        if state["prefs"].get("pace") == "slower" and not unit.get("independent"):
            plan.demo_block, plan.demo = _demo_for(state, pack, session_id, unit)
            plan.worked = plan.demo is not None
        _alt_struggle(unit, plan)
        return plan
    if intent == "ask_question":
        return TurnPlan(move="answer_question", stage="try_it", ask=True, situation="question")
    if intent == "another_example":
        block, demo = _demo_for(state, pack, session_id, unit)
        plan = TurnPlan(move="example", stage="worked_example", demo_block=block, demo=demo,
                        worked=demo is not None, ask=True, situation="another")  # fmt: skip
        plan.events.append({"kind": "alternative_request", "unit_id": unit["unit_id"]})
        return plan
    if intent == "wait":
        return TurnPlan(move="pause", stage="try_it", situation="slow",
                        ask=False)  # fmt: skip
    if intent == "skip":
        return _skip(state, pack, session_id, now)
    if intent == "slow_down":
        state["prefs"]["pace"] = "slower"
        pending["hint_level"] = max(pending["hint_level"], 1)
        return TurnPlan(
            move="hint",
            stage="try_it",
            hint_level=pending["hint_level"],
            ask=True,
            situation="slow",
        )
    if intent == "speed_up":
        state["prefs"]["pace"] = "faster"
        return TurnPlan(move="clarify", stage="try_it", ask=True, situation="fast")
    return TurnPlan(move="clarify", stage="try_it", ask=True, situation="clarify")


def _answer(
    state: dict[str, Any], pack: TopicPack, session_id: str, text: str, now: datetime
) -> TurnPlan:
    pending = state["pending"]
    unit = current_unit(state)
    question = pending_question(state)
    assert question is not None
    result = pack.assess(question, text)
    asked_at = datetime.fromisoformat(pending["asked_at"])
    seconds = max(0.0, (now - asked_at).total_seconds())

    if result.verdict == "unclear":
        plan = TurnPlan(
            move="clarify",
            stage="try_it",
            assessment=result,
            ask=True,
            situation="clarify",
            response_seconds=seconds,
        )
        return plan

    events: list[dict[str, Any]] = [{
        "kind": "answer", "unit_id": unit["unit_id"], "verdict": result.verdict,
        "misconception_id": result.misconception_id, "value": seconds,
        "detail": {"question": question.prompt, "answer": text[:300],
                   "diagnosis": result.diagnosis, "attempt": pending["attempt"],
                   "hint_level": pending["hint_level"]},
    }]  # fmt: skip
    unit["mastery"] = mastery.update(
        unit["mastery"], result.verdict, question.answer_format, pending["hint_level"]
    )
    if result.verdict != "correct":
        # Kept for the student's revision notes: what they said and what the right idea is.
        # The model solution is only shown once this question is no longer being asked.
        state.setdefault("corrections", []).append({
            "question_id": pending["question_id"], "unit_title": unit["title"],
            "question": question.prompt.split("\n")[0][:300], "answer": text[:300],
            "verdict": result.verdict, "feedback": result.feedback[:400],
            "misconception_id": result.misconception_id,
            "solution": (question.worked.text if question.worked else "")[:600],
        })  # fmt: skip
        del state["corrections"][:-MAX_CORRECTIONS]
    struggles: list[Struggle] = []
    if result.misconception_id:
        events.append(
            {
                "kind": "misconception",
                "unit_id": unit["unit_id"],
                "misconception_id": result.misconception_id,
                "value": result.confidence,
                "detail": {"answer": text[:300]},
            }
        )
        seen = unit["misconceptions"]
        seen[result.misconception_id] = seen.get(result.misconception_id, 0) + 1
        if seen[result.misconception_id] == 2:
            struggles.append(
                Struggle(
                    "repeated_misconception",
                    f"Made the same mistake twice in '{unit['title']}'.",
                    result.misconception_id,
                )
            )

    if result.verdict == "correct":
        state["streak"] += 1
        unit["correct"] += 1
        state["pace"].append({"seconds": seconds, "attempts": pending["attempt"]})
        if state.get("reteach_style"):
            events.append(
                {
                    "kind": "style_helped",
                    "unit_id": unit["unit_id"],
                    "detail": {"style": state["reteach_style"]},
                }
            )
            state["reteach_style"] = None
        state["pending"] = None
        threshold = mastery.threshold(pace_label(state))
        if unit["mastery"] >= threshold or unit["asked"] >= MAX_QUESTIONS_PER_UNIT:
            if unit["mastery"] >= threshold:
                unit["status"] = "mastered"
                events.append(
                    {"kind": "unit_mastered", "unit_id": unit["unit_id"], "value": unit["mastery"]}
                )
            else:
                unit["status"] = "needs_review"
                struggles.append(
                    Struggle(
                        "unit_not_mastered",
                        f"Moved on from '{unit['title']}' before it was secure.",
                    )
                )
            plan = _advance(state, pack, session_id, now)
            plan.assessment, plan.response_seconds = result, seconds
            plan.events = events + plan.events
            plan.struggles = struggles + plan.struggles
            return plan
        _ask_new(state, pack, session_id, now, _difficulty(state))
        situation = "streak" if state["streak"] >= 2 else "correct"
        return TurnPlan(
            move="praise_practice",
            stage="try_it",
            assessment=result,
            ask=True,
            new_question=True,
            situation=situation,
            response_seconds=seconds,
            events=events,
            struggles=struggles,
        )

    state["streak"] = 0
    pending["attempt"] += 1
    if result.verdict == "partially_correct":
        return TurnPlan(
            move="targeted_feedback",
            stage="feedback",
            assessment=result,
            ask=True,
            situation="partial",
            response_seconds=seconds,
            events=events,
            struggles=struggles,
        )
    wrong_attempts = pending["attempt"] - 1
    if result.remediation is not None:
        # A known mistake with authored re-teaching: acknowledge what was right, re-teach the
        # distinction on the board, then a FRESH question (the old one would just be recalled).
        state["reteach_style"] = state["strategy"]
        events.append(
            {
                "kind": "reteach",
                "unit_id": unit["unit_id"],
                "detail": {"style": "remediation", "reason": result.diagnosis},
            }
        )
        _ask_new(state, pack, session_id, now, _difficulty(state))
        return TurnPlan(
            move="targeted_feedback",
            stage="feedback",
            assessment=result,
            remediation=result.remediation,
            ask=True,
            new_question=True,
            situation="wrong",
            response_seconds=seconds,
            events=events,
            struggles=struggles,
        )
    if wrong_attempts >= MAX_ATTEMPTS_BEFORE_WORKED:
        plan = _worked_and_fresh(state, pack, session_id, now, reason="incorrect")
        plan.assessment, plan.response_seconds = result, seconds
        plan.events = events + plan.events
        plan.struggles = struggles + plan.struggles
        return plan
    pending["hint_level"] = max(pending["hint_level"], wrong_attempts)
    events.append({"kind": "hint", "unit_id": unit["unit_id"], "value": pending["hint_level"]})
    return TurnPlan(
        move="targeted_feedback",
        stage="feedback",
        assessment=result,
        ask=True,
        hint_level=pending["hint_level"],
        situation="wrong" if wrong_attempts == 1 else "wrong_again",
        response_seconds=seconds,
        events=events,
        struggles=struggles,
    )


def _worked_and_fresh(
    state: dict[str, Any], pack: TopicPack, session_id: str, now: datetime, reason: str
) -> TurnPlan:
    unit = current_unit(state)
    old = pending_question(state)
    state["pace"].append({"seconds": 120.0, "attempts": state["pending"]["attempt"]})
    struggles = [
        Struggle(
            "stuck_on_question",
            f"Needed the worked solution in '{unit['title']}' after several tries.",
        )
    ]
    state["strategy"] = _next_style(state, pack)
    unit["strategies_tried"].append(state["strategy"])
    state["reteach_style"] = state["strategy"]
    _ask_new(state, pack, session_id, now, "easy")
    return TurnPlan(
        move="worked_step",
        stage="worked_example",
        worked=True,
        demo=old,
        ask=True,
        new_question=True,
        clear_board=True,
        situation="worked",
        struggles=struggles,
        events=[
            {
                "kind": "reteach",
                "unit_id": unit["unit_id"],
                "detail": {"style": state["strategy"], "reason": reason},
            }
        ],
    )


def _advance(state: dict[str, Any], pack: TopicPack, session_id: str, now: datetime) -> TurnPlan:
    done = current_unit(state)
    nxt = next(
        (
            i
            for i in range(state["unit_index"] + 1, len(state["units"]))
            if state["units"][i]["status"] != "mastered" or state["units"][i].get("review")
        ),
        None,
    )
    if nxt is None:
        state["completed"] = True
        state["phase"] = "completed"
        state["stage"] = "recap"
        return TurnPlan(
            move="complete",
            stage="recap",
            advanced_from=done["unit_id"],
            completed=True,
            situation="complete",
            events=[{"kind": "session_completed", "unit_id": done["unit_id"]}],
        )
    state["unit_index"] = nxt
    state["stage"] = "explore"
    state["phase"] = "teaching"
    if not state["prefs"].get("teaching_style"):
        state["strategy"] = state.get("inferred_style") or state["strategy"]
    plan = TurnPlan(move="praise_advance", stage="explore", advanced_from=done["unit_id"],
                    situation="advance")  # fmt: skip
    return _teach_unit(state, pack, session_id, now, plan)


def _skip(state: dict[str, Any], pack: TopicPack, session_id: str, now: datetime) -> TurnPlan:
    """Deliberate skip: show this question's solution, then move on to the next part."""
    unit = current_unit(state)
    old = pending_question(state)
    state["pending"] = None
    if unit["status"] != "mastered":
        unit["status"] = "needs_review"
    plan = _advance(state, pack, session_id, now)
    plan.move = "skip" if not plan.completed else plan.move
    plan.situation = "worked" if not plan.completed else plan.situation
    plan.events = [
        {
            "kind": "reteach",
            "unit_id": unit["unit_id"],
            "detail": {"style": state["strategy"], "reason": "skip"},
        }
    ] + plan.events
    plan.skipped = old
    return plan

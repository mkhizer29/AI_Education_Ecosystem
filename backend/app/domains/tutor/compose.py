"""Turns a `TurnPlan` into the instructor message: chat text, speech, whiteboard actions and the
ordered `TutorTurn.events` timeline (speak a line -> write it on the board -> next line ...).

Who writes what
* Content (explanations, worked steps, hints, questions) comes from the topic pack, so it is
  always correct and the board is written line by line in sync with speech.
* The personality tells the whole turn (narration.py): the opening reaction and every teaching
  beat are retold in character by the configured language model, beat by beat, and each retelling
  is checked against the content it came from. Without a model, or for a beat that fails a check,
  the checked sentences are told with the personality's built-in lines (delivery.py). Questions,
  answer keys, equations and diagrams are never model-written.
"""

import json
import logging
import re
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
from dataclasses import dataclass, field
from random import Random
from typing import Any

from pydantic import TypeAdapter, ValidationError

from app.contracts.instructor import WhiteboardAction
from app.contracts.tutor import TutorEvent
from app.domains.instructor.replies import UnusableReplyError, parse_reply, to_speech
from app.domains.tutor import narration, personality, safety
from app.domains.tutor import plan as lesson_plan
from app.domains.tutor.engine import TurnPlan, current_unit, pace_label, pending_question
from app.domains.tutor.topics.base import Explanation, TopicPack

logger = logging.getLogger("app.tutor")

_ACTION = TypeAdapter(WhiteboardAction)
_EVENT = TypeAdapter(TutorEvent)
_EVENT_FOR = {
    "write_math": ("write_board", "write"),
    "write_text": ("write_board", "write"),
    "highlight": ("highlight", "point"),
    "plot_function": ("plot_graph", "point"),
    "draw_geometry": ("draw_diagram", "write"),
    "draw_figure": ("draw_diagram", "write"),
    "clear": ("clear_board", "idle"),
}
_SENTENCE = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9'\"$(])")
OPENING_WORDS = 45
ANSWER_WORDS = 110
# How long a student waits for the in-character telling before the built-in personality wording
# is used instead (same facts, same board). The model may otherwise take up to 2 x 60 s.
MODEL_BUDGET_S = 7.0
_MODEL_POOL = ThreadPoolExecutor(max_workers=4, thread_name_prefix="tutor-model")


def _generate(model: Any, **kw: Any) -> str:
    """The tutor always has built-in wording ready, so it never queues for the free-tier budget:
    if this minute's budget is used up, it says its own lines straight away."""
    import inspect

    try:
        params = inspect.signature(model.generate).parameters
    except (TypeError, ValueError):
        params = {}
    if "max_wait" in params or any(p.kind is p.VAR_KEYWORD for p in params.values()):
        kw["max_wait"] = 0
    return model.generate(**kw)


def _within_budget(call: Any, budget: float | None = None) -> Any:
    """Run a model call, but stop waiting after `budget` seconds (TimeoutError)."""
    future = _MODEL_POOL.submit(call)
    try:
        return future.result(timeout=MODEL_BUDGET_S if budget is None else budget)
    except FutureTimeout as exc:
        future.cancel()  # a late answer is simply dropped
        raise TimeoutError(f"no answer within {budget or MODEL_BUDGET_S:.0f} s") from exc


MAX_ACTIONS = 32

GESTURE = {
    "example": "point", "pause": "listen", "skip": "explain",
    "introduce": "wave", "praise_advance": "celebrate", "praise_practice": "celebrate",
    "targeted_feedback": "encourage", "hint": "think", "reteach": "explain",
    "worked_step": "encourage", "answer_question": "explain", "clarify": "listen",
    "teach": "explain", "complete": "celebrate", "resume": "listen",
}  # fmt: skip


@dataclass
class Composed:
    text: str
    speech_text: str
    whiteboard_actions: list[dict[str, Any]]
    events: list[dict[str, Any]]
    rendered_by: str


@dataclass
class _Builder:
    actions: list[dict[str, Any]] = field(default_factory=list)
    events: list[dict[str, Any]] = field(default_factory=list)
    beat: int = -1
    block: int = 0
    on_board: set[str] = field(default_factory=set)
    refs: dict[str, str] = field(default_factory=dict)  # ref -> action_id, for the whole turn
    told: list[narration.Beat] = field(default_factory=list)  # every spoken beat, with its role
    group: int = 0  # consecutive beats of one explanation share a group

    def _event(self, payload: dict[str, Any]) -> None:
        payload = {"event_id": f"ev_{len(self.events) + 1:03d}", **payload}
        self.events.append(_EVENT.validate_python(payload).model_dump(mode="json"))

    def speak(
        self, text: str, speech: str, gesture: str, tone: str = "neutral", role: str = "opening"
    ) -> None:
        text, speech = text.strip(), (speech or to_speech(text)).strip()
        if not text:
            return
        self.beat += 1
        self._event(
            {
                "type": "speak",
                "beat": self.beat,
                "text": text,
                "speech_text": speech,
                "tone": tone,
                "gesture": gesture,
            }
        )
        self.told.append(narration.Beat(self.events[-1], role, block=self.group))

    def board(self, items: list[dict[str, Any]]) -> None:
        """Write board items as part of the current beat.

        Refs last for the whole turn, so a later beat can highlight an item or add a layer to a
        figure drawn by an earlier beat (`target_ref`, `layer_of_ref`)."""
        self.block += 1
        refs = self.refs
        for raw in items:
            if len(self.actions) >= MAX_ACTIONS:
                return
            item = dict(raw)
            kind = item.get("type")
            action_id = f"wb_{len(self.actions) + 1:03d}"
            ref = item.pop("ref", None)
            if kind == "highlight":
                target = refs.get(str(item.pop("target_ref", "")))
                if target is None or target not in self.on_board:
                    continue
                item["target_action_id"] = target
            if "layer_of_ref" in item:
                base = refs.get(str(item.pop("layer_of_ref")))
                if base is None or base not in self.on_board:
                    continue
                item["layer_of"] = base
            try:
                action = _ACTION.validate_python({**item, "action_id": action_id})
            except ValidationError as exc:
                logger.warning("Dropped invalid board item %s: %s", kind, exc.errors()[:1])
                continue
            self.actions.append(action.model_dump(mode="json", by_alias=True, exclude_none=False))
            if self.told:
                self.told[-1].board.append(self.actions[-1])
            if kind == "clear":
                self.on_board.clear()
            elif kind != "highlight" and not item.get("layer_of"):
                self.on_board.add(action_id)
            if ref:
                refs[str(ref)] = action_id
            event_type, gesture = _EVENT_FOR[kind]
            self._event(
                {
                    "type": event_type,
                    "beat": max(self.beat, 0),
                    "action_id": action_id,
                    "gesture": gesture,
                }
            )

    def explanation(
        self, exp: Explanation, gesture: str = "explain", role: str = "explain"
    ) -> None:
        """Split into beats: each sentence group is spoken while its board items are written."""
        self.group += 1
        sentences = [s for s in _SENTENCE.split(exp.text.strip()) if s.strip()]
        spoken = [s for s in _SENTENCE.split(exp.speech.strip()) if s.strip()]
        groups = _board_groups(exp.board)
        beats = max(1, min(len(sentences), max(len(groups), 1)))
        text_chunks = _chunks(sentences, beats)
        speech_chunks = _chunks(spoken, beats) if len(spoken) == len(sentences) else None
        board_chunks = _chunks(groups, beats)
        for i in range(beats):
            text = " ".join(text_chunks[i])
            speech = " ".join(speech_chunks[i]) if speech_chunks else to_speech(text)
            self.speak(
                text,
                speech,
                gesture if i == 0 else "write" if board_chunks[i] else "explain",
                role=role,
            )
            if self.told:
                self.told[-1].first, self.told[-1].last = i == 0, i == beats - 1
            self.board([item for group in board_chunks[i] for item in group])

    def event(self, payload: dict[str, Any]) -> None:
        self._event(payload)


def _is_note(item: dict[str, Any]) -> bool:
    return item.get("style") in ("heading", "bullet")


def _board_groups(board: list[dict[str, Any]]) -> list[list[dict[str, Any]]]:
    """Group each visible item with what belongs to its beat: the highlights that follow it, and
    the revision-note bullet written beside a drawing or line. A heading leads into the next item.
    """
    groups: list[list[dict[str, Any]]] = []
    for item in board:
        last = groups[-1] if groups else None
        joins = last is not None and (
            item.get("type") == "highlight"
            or all(i.get("style") == "heading" for i in last)
            or (item.get("style") == "bullet" and any(not _is_note(i) for i in last))
        )
        if joins and last is not None:
            last.append(item)
        else:
            groups.append([item])
    return groups


def with_notes(exp: Explanation, notes: list[dict[str, Any]]) -> Explanation:
    """The explanation with its revision notes written in step with it: the heading before the
    first item, and each bullet straight after the drawing or line it goes with (bullet i with
    board group i, spread evenly when the counts differ). Bullets join their group's beat, so the
    beats stay as long as before."""
    if not notes:
        return exp
    heading = [n for n in notes if n.get("style") == "heading"][:1]
    bullets = [n for n in notes if n.get("style") != "heading"]
    groups = _board_groups(exp.board)
    if not groups:
        groups = [[b] for b in bullets]
    else:
        many = len(bullets) >= len(groups)
        for j, bullet in enumerate(bullets):
            at = j if many else (j + 1) * len(groups) // len(bullets) - 1
            groups[max(0, min(at, len(groups) - 1))].append(bullet)
    if heading:
        groups = [[*heading, *groups[0]], *groups[1:]] if groups else [heading]
    return Explanation(exp.text, exp.speech, [item for g in groups for item in g])


def _chunks(items: list[Any], n: int) -> list[list[Any]]:
    if n <= 0:
        return []
    out: list[list[Any]] = [[] for _ in range(n)]
    for i, item in enumerate(items):
        out[min(n - 1, i * n // max(len(items), 1))].append(item)
    return out


_ASK_TAIL = re.compile(
    r"\s*(Answer yes or no\.|What equation do you get\?|Write the new equation\.|"
    r"What is \$y\$\?)\s*$"
)


def _demo_intro(prompt: str) -> str:
    """'Solve ...:\n$a$\n$b$' -> 'Watch this one. Solve ...: $a$, $b$.'"""
    lines = [line.strip() for line in prompt.split("\n") if line.strip()]
    head, maths = lines[0], [m for m in lines[1:] if m.startswith("$")]
    text = _ASK_TAIL.sub("", " ".join([head, ", ".join(maths)]).strip())
    if text and text[-1] not in ".?!:":
        text += "."
    return f"Watch this one. {text}"


def _is_maths(state: dict[str, Any]) -> bool:
    return bool(state.get("is_maths", True))


# --- Opening line ------------------------------------------------------------------------------
def offline_opening(plan: TurnPlan, state: dict[str, Any], rng: Random) -> str:
    prefs = state["prefs"]
    pid, intensity = prefs["personality"], prefs.get("intensity", 2)
    name = state.get("student_name") or "there"
    unit = current_unit(state)

    topic = state.get("topic_name") or "this topic"

    mild = bool(prefs.get("mild_language"))

    def say(situation: str, **values: str) -> str:
        return personality.line(pid, situation, rng, intensity, maths=_is_maths(state), mild=mild,
                                name=name, topic=topic, **values)  # fmt: skip

    parts: list[str] = []
    if plan.move == "introduce":
        # Greeting only: the hook, the plan and the first idea follow in that order.
        parts.append(say("greeting"))
    elif plan.move == "praise_advance":
        parts += [
            say(plan.situation if plan.situation != "advance" else "correct"),
            say("advance"),
            say("intro", title=_mid_sentence(unit["title"])),
        ]
    elif plan.move == "praise_practice":
        parts += [say(plan.situation), say("practice")]
    elif plan.move == "pause":
        parts.append("Sure, take your time. I'll wait.")
        parts.append("Answer whenever you're ready, or ask me anything.")
    elif plan.situation == "board_unclear":
        parts.append("I couldn't tell which part of the board you meant. Tap that line, or "
                     "circle it again, and I'll explain it.")  # fmt: skip
    elif plan.move == "skip":
        parts.append("No problem, let's look at the answer and keep going.")
    elif plan.move == "complete":
        parts += [say("correct") if plan.assessment else "", say("complete")]
    else:
        parts.append(say(plan.situation))
    if plan.assessment and plan.assessment.verdict != "correct":
        parts.append(plan.assessment.feedback)
    pending = state.get("pending") or {}
    if plan.move == "clarify" and not plan.assessment and pending.get("answer_format") == "choice":
        letters = "ABCDEF"[: len(pending.get("choices") or [])]
        if len(letters) > 2:
            parts.append(f"Pick one of the options, {letters[0]} to {letters[-1]}.")
    return " ".join(p for p in parts if p)


def _subject(state: dict[str, Any]) -> str:
    return str(state.get("subject_name") or "maths").lower()


def _student_profile(state: dict[str, Any], memory_summary: str | None) -> str:
    lines = [f"Pace: {pace_label(state)}."]
    if memory_summary:
        lines.append(memory_summary)
    # Only the last few messages are sent; this keeps a long lesson's context.
    lines.append(lesson_plan.digest(state, _misconception_label))
    return " ".join(lines)


def _directive(
    plan: TurnPlan, state: dict[str, Any], pack: TopicPack, fallback: str, words: int
) -> str:
    unit = current_unit(state)
    lines = [
        "Turn plan, decided by the teaching engine (do not change it):",
        f"- Move: {plan.move}. Lesson stage: {plan.stage}.",
        f'- Current unit: "{unit["title"]}".',
        f"- Teaching notes: {pack.teaching_notes(unit['unit_id'])}",
    ]
    if plan.assessment:
        a = plan.assessment
        lines.append(f"- The student's answer was judged {a.verdict.replace('_', ' ')}.")
        if a.verdict != "correct":
            lines.append(f'- Facts to convey in your own words: "{a.feedback}"')
    after = []
    if plan.explain_unit:
        after.append(f'explain "{current_unit(state)["title"]}" on the whiteboard')
    if plan.worked:
        after.append("solve an example line by line on the whiteboard")
    if plan.hint_level:
        after.append(f"give a level-{plan.hint_level} hint")
    if plan.ask:
        after.append("ask the student a question and wait")
    if after:
        lines.append("- Right after your words the engine will " + ", then ".join(after) + ".")
    if plan.about:
        lines.append(
            f'- The student marked this item on the board to ask about it: "{plan.about}". '
            "Answer about that item, using the lesson's own facts."
        )
    if plan.resume:
        lines.append(
            "- The student cut in while you were still explaining. Deal with it briefly; right "
            "after your words the explanation carries on from where it stopped, so don't repeat it."
        )
    if plan.move == "answer_question":
        lines.append(
            f"Answer the student's latest message helpfully in at most {words} words, using "
            "the teaching notes. Keep it to one idea. Do not end with a question."
        )
    else:
        lines.append(
            f"Write ONLY your short in-character reaction, at most {words} words: react to the "
            "student, convey any facts above, and lead into what comes next. Do not teach or "
            "name anything that hasn't been taught yet (the beats do that), do not ask a question, "
            "and never state the answer to the question the student is working on. Do not write "
            "equations, numbers or calculations: the engine shows all the maths. Never contradict "
            "the judgement above."
        )
    lines.append(f'(For reference, a plain version would be: "{fallback}")')
    return "\n".join(lines)


SYSTEM_FORMAT = """\
Reply format: a JSON object with "text" (chat wording; maths as inline LaTeX between single \
dollar signs; plain text, no Markdown), "speech_text" (the same words as they should be spoken: \
plain English, equations said in words, no symbols) and "board" (always an empty list)."""

PERFORM_FORMAT = """\
Reply with a JSON object: {"text": your opening reaction, "beats": [{"id": 0, "text": "..."}]} \
with one beat for every id in "lines"."""


@dataclass
class Rendered:
    """What the model wrote for this turn: its opening (if usable) and its retold beats."""

    opening: tuple[str, str] | None = None
    beats: dict[int, str] = field(default_factory=dict)


def llm_opening(
    model: Any,
    plan: TurnPlan,
    state: dict[str, Any],
    pack: TopicPack,
    student_text: str | None,
    history: list[dict[str, str]],
    fallback: str,
    memory_summary: str | None,
    beats: list[narration.Beat] | None = None,
    taught: set[str] | None = None,
    avoid: list[str] | None = None,
    student_action: dict[str, Any] | None = None,
) -> Rendered:
    """Ask the model for the in-character telling: the opening and every teaching beat, in one
    call. An unusable opening still lets good beats through, and the other way round."""
    if model is None:
        return Rendered()
    words = ANSWER_WORDS if plan.move == "answer_question" else OPENING_WORDS
    lines = narration.performance_lines(beats or [])
    system = "\n\n".join(
        [
            f"You are the voice of an adaptive one-to-one {_subject(state)} tutor in an online "
            "classroom. A teaching engine has already decided what happens in this turn; you "
            "decide how it sounds, and it should sound unmistakably like the personality below "
            "from the first word to the last.",
            personality.style_prompt(_prefs_model(state), state.get("custom_clean")),
            f"Student: {state.get('student_name') or 'the student'}. "
            f"{_student_profile(state, memory_summary)}",
            _directive(plan, state, pack, fallback, words),
            *(
                [
                    "Your opening must not contain these words, the lines introduce them: "
                    + ", ".join(avoid or ["(none)"])
                    + ".",
                    narration.performance_prompt(state["prefs"]["personality"]),
                    PERFORM_FORMAT,
                ]
                if lines
                else [SYSTEM_FORMAT]
            ),
        ]
    )
    user = student_text or "(The lesson is starting. Greet the student and introduce the idea.)"
    # Every student input reaches the model as the same object: what was said or done, how
    # (typed, spoken, board, answer widget), the board item marked, the turn cut into (FYP-25).
    action = _for_model(student_action)
    if lines:
        # One call performs the whole turn; the lines carry the context, so no history is needed.
        content = json.dumps(
            {"student_said": user, **({"student_action": action} if action else {}),
             "lines": lines}, ensure_ascii=False,
        )  # fmt: skip
        messages = [{"role": "user", "content": content}]
    else:
        content = user if not action else f"{user}\n\n[student_action: {json.dumps(action)}]"
        messages = [*history, {"role": "user", "content": content}]
    while messages and messages[0]["role"] != "user":
        messages.pop(0)
    try:
        if lines:
            raw = _within_budget(
                lambda: _generate(model, system=system, messages=messages, schema=narration.SCHEMA)
            )
        else:
            raw = _within_budget(lambda: _generate(model, system=system, messages=messages))
    except Exception as exc:  # provider errors must never stop the lesson
        logger.warning("Tutor model unavailable (%s); using built-in wording", exc)
        return Rendered()
    rendered = Rendered(beats=narration.parse_beats(raw))
    try:
        reply = parse_reply(raw)
    except UnusableReplyError as exc:
        logger.info("Tutor opening unusable (%s); using built-in wording", exc)
        return rendered
    allowed = [fallback, student_text or "", current_unit(state)["title"]]
    allowed.append(str(state.get("topic_name") or ""))
    if plan.move != "answer_question" and (
        extra := narration.new_terms(reply.text, allowed, taught or set())
    ):
        # Seen live: the opening taught the whole lesson (or the answer) before the beats did.
        logger.info("Tutor opening rejected: gives away %s", sorted(extra))
        return rendered
    rendered.opening = _checked_opening(reply.text, reply.speech_text, plan, state, words)
    return rendered


def _checked_opening(
    raw_text: str, raw_speech: str, plan: TurnPlan, state: dict[str, Any], words: int
) -> tuple[str, str] | None:
    """The model's opening if it keeps every rule, else None (built-in wording is used)."""
    text = _limit_words(_plain(raw_text), words)
    speech = _plain(raw_speech)
    if plan.move != "answer_question":
        # Asking is the engine's job: drop any question the model added, or the student
        # would see two different questions in one turn.
        text, removed = _drop_questions(text)
        if removed:
            speech = to_speech(text)
    if not text:
        return None
    if plan.move != "answer_question" and _MATHS.search(text):
        # Seen live: the model redid the arithmetic, wrongly. The engine owns all the maths.
        logger.info("Tutor opening rejected: model wrote maths")
        return None
    if plan.assessment and _contradicts(text, plan.assessment.verdict):
        logger.info("Tutor opening rejected: contradicts the %s verdict", plan.assessment.verdict)
        return None
    if re.search(r"\b(?:the|teaching) (?:engine|system)\b|\bthe beats?\b", text, re.IGNORECASE):
        logger.info("Tutor opening rejected: talks about the software")
        return None
    pending = pending_question(state)
    forbidden = pending.forbidden if pending else []
    mild = bool(state["prefs"].get("mild_language"))
    if safety.is_unsafe_output(text, mild) or safety.reveals_answer(text, forbidden):
        logger.warning("Tutor opening rejected by the safety/answer guard")
        return None
    if not speech or len(speech.split()) > words * 2 or safety.is_unsafe_output(speech, mild):
        speech = to_speech(text)
    return text, speech


_ASKS = re.compile(
    r"\?|\b(?:your turn|try this|try one|have a go|answer yes or no|yes or no)\b", re.IGNORECASE
)


_MATHS = re.compile(r"[=$\\]|\d\s*[-+*/×÷]\s*\d|\b\d+\s*[xy]\b")
_NEGATIVE = re.compile(
    r"\b(?:wrong|incorrect|not (?:quite|right|correct)|missed|mistake|oops|nope|try again|"
    r"isn'?t right|doesn'?t (?:work|fit|satisfy)|actually)\b",
    re.IGNORECASE,
)
_POSITIVE = re.compile(
    r"\b(?:correct|right|nailed|exactly|spot on|well done|great job|perfect|genius)\b",
    re.IGNORECASE,
)


def _contradicts(text: str, verdict: str) -> bool:
    """True when the model's reaction disagrees with the engine's verdict."""
    if verdict == "correct":
        return bool(_NEGATIVE.search(text))
    if verdict == "incorrect":
        return bool(_POSITIVE.search(text)) and not _NEGATIVE.search(text)
    return False


def _drop_questions(text: str) -> tuple[str, bool]:
    """Remove sentences that ask the student something. Returns (text, removed_any)."""
    sentences = [s for s in _SENTENCE.split(text.strip()) if s.strip()]
    kept = [s for s in sentences if not _ASKS.search(s)]
    return " ".join(kept).strip(), len(kept) != len(sentences)


_EMOJI = re.compile(
    "[\U0001f000-\U0001faff\u2600-\u27bf\u2b00-\u2bff\ufe0f\u200d]+", flags=re.UNICODE
)


def _plain(text: str) -> str:
    """Strip Markdown emphasis/headings and emoji the model sometimes adds (chat text is plain +
    $LaTeX$, and it is read aloud: a speech engine would say "seedling" for an emoji)."""
    text = re.sub(
        r"\*\*([^*]+)\*\*|\*([^*\n]+)\*|__([^_]+)__",
        lambda m: next(g for g in m.groups() if g),
        text,
    )
    text = re.sub(r" {2,}", " ", _EMOJI.sub("", text))
    return re.sub(r"^#+\s*", "", text, flags=re.MULTILINE).strip()


def _limit_words(text: str, words: int) -> str:
    if len(text.split()) <= words:
        return text.strip()
    kept: list[str] = []
    for sentence in _SENTENCE.split(text.strip()):
        if len(" ".join([*kept, sentence]).split()) > words:
            break
        kept.append(sentence)
    return " ".join(kept) or " ".join(text.split()[:words]) + "..."


def _prefs_model(state: dict[str, Any]) -> Any:
    from app.contracts.tutor import TutorPreferences

    prefs = {k: v for k, v in state["prefs"].items() if k in TutorPreferences.model_fields}
    return TutorPreferences.model_validate(prefs)


# --- Whole turn --------------------------------------------------------------------------------
def compose(
    plan: TurnPlan,
    state: dict[str, Any],
    pack: TopicPack,
    rng: Random,
    *,
    model: Any = None,
    student_text: str | None = None,
    history: list[dict[str, str]] | None = None,
    memory_summary: str | None = None,
    student_action: dict[str, Any] | None = None,
) -> Composed:
    prefs = state["prefs"]
    pid, intensity = prefs["personality"], prefs.get("intensity", 2)
    p = personality.get(pid)
    seen: dict[str, list[int]] = state.setdefault("lines_used", {})

    said: set[str] = set()  # how this turn's lines start: no catchphrase twice in one turn

    def start_of(text: str) -> str:
        return " ".join(re.findall(r"[a-z']+", text.lower())[:2])

    def lead_in(role: str) -> str:
        for _ in range(4):
            line = narration.lead_in(pid, role, rng, seen, intensity)
            if not line or start_of(line) not in said:
                break
        else:
            line = ""  # every option opens like something already said: say nothing extra
        if line:
            said.add(start_of(line))
        return line

    b = _Builder()
    if plan.assessment and plan.assessment.verdict != "unclear":
        a = plan.assessment
        misconception = None
        if a.misconception_id:
            misconception = {
                "misconception_id": a.misconception_id,
                "label": _misconception_label(a.misconception_id),
                "confidence": a.confidence or 0.5,
            }
        b.event({"type": "feedback", "verdict": a.verdict, "misconception": misconception})

    tone = (
        p.tone_correct
        if plan.assessment and plan.assessment.verdict == "correct"
        else p.tone_wrong
        if plan.assessment
        else "neutral"
    )
    if tone == "neutral" and pid in ("playful_savage", "juicy_gossip"):
        tone = "playful"
    if plan.clear_board:
        b.board([{"type": "clear"}])
    fallback = offline_opening(plan, state, rng)
    said.add(start_of(fallback))
    b.speak(fallback, to_speech(fallback), GESTURE.get(plan.move, "explain"), tone)
    opening = b.told[-1] if b.told else None

    if plan.intro:
        intro = getattr(pack, "intro", None)
        if callable(intro):
            b.explanation(intro(), "wave", "hook")
        agenda = getattr(pack, "agenda", None)
        if callable(agenda):
            # What we'll cover: said plainly and written as the first notes.
            plan_of = agenda()
            lead = lead_in("agenda") or "Here's the plan."
            b.speak(f"{lead} {plan_of.text}".strip(), f"{lead} {plan_of.speech}".strip(),
                    "point", role="agenda")  # fmt: skip
            b.board(plan_of.board)
        elif plan.move == "introduce":
            line = personality.line(pid, "intro", rng, intensity, maths=_is_maths(state),
                                    title=_mid_sentence(current_unit(state)["title"]))  # fmt: skip
            b.speak(line, to_speech(line), "point", role="transition")
    if plan.skipped is not None:
        b.explanation(plan.skipped.worked, "write", "skipped")
    if plan.explain_unit:
        explanation = pack.explain(plan.explain_unit, state["strategy"])
        notes = getattr(pack, "notes", None)
        if plan.clear_board and callable(notes):
            # First time this idea is taught on a fresh board: build its revision notes too.
            explanation = with_notes(explanation, notes(plan.explain_unit))
        b.explanation(explanation)
    if plan.worked and plan.demo:
        demo = plan.demo
        intro_line = _demo_intro(demo.prompt) if plan.move == "teach" else ""
        role = "example" if plan.move in ("teach", "example") else "worked"
        if plan.move in ("introduce", "praise_advance", "example"):
            intro_line = _demo_intro(demo.prompt)
        if intro_line:
            b.speak(intro_line, to_speech(intro_line), "point", role="set_up")
            b.board(demo.board)
        b.explanation(demo.worked, "write", role)
    if plan.demo_block is not None:
        b.explanation(plan.demo_block, "write", "example")
    if plan.remediation is not None:
        b.explanation(plan.remediation, "point", "remediate")
    if plan.hint_level and not plan.worked:
        question = pending_question(state)
        if question:
            hint = question.hints[min(plan.hint_level, 3) - 1]
            lead = "" if plan.situation == "hint" else lead_in("hint")
            b.speak(
                f"{lead} {hint.text}".strip(), f"{lead} {hint.speech}".strip(), "point", role="hint"
            )
            b.board(hint.board)
            b.event(
                {
                    "type": "give_hint",
                    "level": plan.hint_level,
                    "text": hint.text,
                    "speech_text": hint.speech,
                }
            )
    if plan.completed:
        recap_block = getattr(pack, "recap", None)
        if callable(recap_block):
            recap = recap_block()
            if any(a.get("style") == "heading" for a in recap.board):
                b.board([{"type": "clear"}])  # the recap notes get a page of their own
            b.explanation(recap, "celebrate", "recap")
            mastered = _mastered_line(state)
            if mastered:
                b.speak(mastered, to_speech(mastered), "celebrate", "celebrating", "summary")
        else:
            recap = _recap(state)
            b.speak(recap, to_speech(recap), "celebrate", "celebrating", "recap")

    if plan.resume:
        # Cut in mid-explanation: after dealing with it, lead back into the interrupted turn,
        # which the classroom then carries on from the beat that was cut (FYP-21).
        back = lead_in("resume") or "Back to where we were."
        b.speak(back, to_speech(back), "point", role="resume")

    question_id = None
    if plan.ask and state.get("pending"):
        pending = state["pending"]
        question = pending_question(state)
        assert question is not None
        role = "ask" if plan.new_question else "reask"
        lead = lead_in(role)
        b.speak(
            f"{lead} {_one_line(question.prompt)}".strip(),
            f"{lead} {question.prompt_speech}".strip(),
            "point",
            "curious",
            role,
        )
        if plan.new_question or plan.clear_board:
            b.board(question.board)
        question_id = pending["question_id"]
        b.event({"type": "ask_question", "question": question_contract(state)})
    elif state.get("pending") and not plan.completed:
        question_id = state["pending"]["question_id"]  # paused: still waiting on this one

    # The whole turn is planned; now the personality tells it.
    vocab = narration.vocabulary(b.told, _key_terms(state, pack))
    pending_spec = pending_question(state)
    forbidden = pending_spec.forbidden if pending_spec else []
    rendered = llm_opening(
        model,
        plan,
        state,
        pack,
        student_text,
        history or [],
        fallback,
        memory_summary,
        narration.retellable(b.told),
        narration.taught_terms(b.told, _answer_terms(pack)),
        narration.avoid_words(b.told, _answer_terms(pack)),
        student_action,
    )
    opening_text, opening_speech = rendered.opening or (fallback, to_speech(fallback))
    if plan.move == "answer_question" and rendered.opening is None:
        unit = current_unit(state)
        if plan.about:  # a marked board item: say which, and answer about it
            pointed = f"You marked “{_short(plan.about)}”."
            answer = (offline_answer(pack, f"{plan.about} {student_text or ''}", exclude=plan.about)
                      or offline_answer(pack, plan.about) or "")  # fmt: skip
            opening_text = f"{fallback} {pointed} {answer}".strip()
        else:
            answer = offline_answer(pack, student_text or "") or pack.teaching_notes(
                unit["unit_id"]
            )
            opening_text = (
                f"{fallback} {answer} If that still feels fuzzy, ask me to explain it another way."
            ).strip()
        opening_speech = to_speech(opening_text)
    if opening is not None:
        opening.event["text"], opening.event["speech_text"] = opening_text, opening_speech
    retold = narration.apply(
        b.told, pid, intensity, rng, seen, rendered.beats, vocab, forbidden, _plain,
        mild_language=bool(prefs.get("mild_language")),
    )  # fmt: skip

    suggestions = (
        ["Give me a hint", "Explain it differently", "Another example", "Skip"]
        if question_id
        else ["What should I revise next?"]
        if plan.completed
        else ["Got it, show me an example", "Explain it differently", "I already know this"]
    )
    placeholder = None
    if question_id:
        example = state["pending"].get("answer_example")
        placeholder = f"Type your answer, e.g. {example}" if example else "Type your answer"
    b.event(
        {
            "type": "await_input",
            "question_id": question_id,
            "suggestions": suggestions,
            "placeholder": placeholder,
        }
    )
    return Composed(
        text="\n\n".join(beat.event["text"] for beat in b.told),
        speech_text=" ".join(beat.event["speech_text"] for beat in b.told),
        whiteboard_actions=b.actions,
        events=b.events,
        rendered_by="llm" if rendered.opening or retold else "offline",
    )


_ASKING_WORDS = {
    "what", "whats", "why", "how", "when", "where", "which", "who", "does", "do", "is", "are",
    "the", "a", "an", "of", "in", "it", "its", "that", "this", "mean", "means", "meaning", "can",
    "you", "explain", "tell", "me", "about", "again", "wait", "please", "so", "and", "to", "for",
    "was", "were", "be", "did", "there", "they", "them", "i", "dont", "understand", "get",
}  # fmt: skip


def _short(text: str, limit: int = 70) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 1].rsplit(" ", 1)[0] + "…"


def _for_model(action: dict[str, Any] | None) -> dict[str, Any] | None:
    """The student action as the model sees it: no ids it can't use."""
    if not action:
        return None
    keep = ("modality", "intent", "text", "interruption", "client_at")
    out = {k: action[k] for k in keep if action.get(k) is not None}
    board = action.get("board")
    if board:
        out["board"] = {"gesture": board["gesture"], "interpreted": board["interpreted"],
                        "item": board.get("text"), "confidence": board["confidence"]}  # fmt: skip
    return out


def offline_answer(
    pack: TopicPack, question: str, most: int = 2, exclude: str | None = None
) -> str | None:
    """Answer a side question from the lesson's own checked sentences: the ones sharing the most
    content words with the question (key points first on a tie). None when nothing matches, so
    nothing unrelated is said with confidence."""
    facts = getattr(pack, "facts", None)
    if not callable(facts):
        return None
    words = {narration._stem(w) for w in re.findall(r"[a-z]{2,}", question.lower())
             if w not in _ASKING_WORDS}  # fmt: skip
    if not words:
        return None
    scored = []
    skip = " ".join((exclude or "").lower().split())
    for i, fact in enumerate(facts()):
        if skip and " ".join(fact.lower().split()) == skip:
            continue  # explaining a marked line means more than reading it back
        have = {narration._stem(w) for w in re.findall(r"[a-z]{2,}", fact.lower())}
        hits = len(words & have)
        if hits:
            scored.append((-hits, i, fact.strip()))
    if not scored:
        return None
    best = sorted(scored)[:most]
    top = best[0][0]
    chosen = [f for score, _, f in best if score == top or len(best) == 1][:most]
    text = " ".join(f if f.endswith((".", "!", "?")) else f + "." for f in chosen)
    return text[:400]


def _one_line(prompt: str) -> str:
    """A multi-line prompt as running text; equations on their own lines get a comma between."""
    return re.sub(r"\$\n\$", "$, $", prompt).replace("\n", " ")


def _key_terms(state: dict[str, Any], pack: TopicPack) -> list[str]:
    """Words the lesson's facts hang on, beyond what is written on the board this turn."""
    return [u["title"] for u in state["units"] if not u.get("independent")] + _answer_terms(pack)


def _answer_terms(pack: TopicPack) -> list[str]:
    more = getattr(pack, "key_terms", None)
    return list(more()) if callable(more) else []


def question_contract(state: dict[str, Any]) -> dict[str, Any]:
    p = state["pending"]
    unit = current_unit(state)
    return {
        "question_id": p["question_id"],
        "unit_id": p["unit_id"],
        "concept_id": unit.get("concept_id"),
        "prompt": p["prompt"],
        "prompt_speech": p["prompt_speech"],
        "answer_format": p["answer_format"],
        "variables": p["variables"],
        "choices": p.get("choices") or [],
        "answer_example": p.get("answer_example"),
        "difficulty": p["difficulty"],
        "attempt": p["attempt"],
        "asked_at": p["asked_at"],
        "interaction": p.get("interaction"),
    }


_LABELS: dict[str, str] = {}


def set_misconception_labels(labels: dict[str, str]) -> None:
    _LABELS.update(labels)


def _misconception_label(mid: str) -> str:
    return _LABELS.get(mid) or mid.removeprefix("misc_").replace("_", " ")


_SENTENCE_WORDS = {
    "the", "a", "an", "inside", "more", "what", "how", "why", "solve", "eliminate", "scaling",
    "using", "finding", "balancing", "working",
}  # fmt: skip


def _mid_sentence(title: str) -> str:
    """ "The speed equation" -> "the speed equation"; keeps "DNA ..." and "Newton's ..."."""
    first = title.split(" ", 1)[0]
    return title[0].lower() + title[1:] if first.lower() in _SENTENCE_WORDS else title


def _mastered_line(state: dict[str, Any]) -> str:
    secure = [u["title"] for u in state["units"] if u["status"] == "mastered"
              and not u.get("independent")]  # fmt: skip
    review = [u["title"] for u in state["units"] if u["status"] == "needs_review"]
    parts = []
    if secure:
        parts.append("You've mastered: " + ", ".join(secure) + ".")
    if review:
        parts.append("Worth another look: " + ", ".join(review) + ".")
    return " ".join(parts)


def _recap(state: dict[str, Any]) -> str:
    secure = [u["title"] for u in state["units"] if u["status"] == "mastered"]
    review = [u["title"] for u in state["units"] if u["status"] == "needs_review"]
    text = (
        "Recap: elimination means matching a pair of coefficients, adding or subtracting to "
        "remove that unknown, solving, substituting back, and checking in both equations."
    )
    if review:
        text += f" Worth another look later: {', '.join(review)}."
    elif secure:
        text += " Every step is secure."
    return text


def history_for_model(rows: list[Any], limit: int = 4) -> list[dict[str, str]]:
    turns = []
    for m in rows[-limit:]:
        role = "assistant" if m.role == "instructor" else "user"
        content = m.text[:600]  # small window: keeps each call well inside the free-tier budget
        if role == "assistant":
            content = json.dumps({"text": content, "speech_text": "", "board": []})
        turns.append({"role": role, "content": content})
    return turns

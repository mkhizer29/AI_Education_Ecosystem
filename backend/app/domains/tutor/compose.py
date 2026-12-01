"""Turns a `TurnPlan` into the instructor message: chat text, speech, whiteboard actions and the
ordered `TutorTurn.events` timeline (speak a line -> write it on the board -> next line ...).

Who writes what
* Maths content (explanations, worked steps, hints, questions) comes from the topic pack, so it
  is always correct and the board is written line by line in sync with speech.
* The opening reaction of each turn ("Ooh, bold choice. Wrong, but bold.") is phrased in
  character by the configured language model, or by built-in personality lines when no model is
  available, the provider fails, or the model's text breaks a rule (too long, unsafe wording,
  reveals the pending answer). Side questions are answered by the model when available.
"""

import json
import logging
import re
from dataclasses import dataclass, field
from random import Random
from typing import Any

from pydantic import TypeAdapter, ValidationError

from app.contracts.instructor import WhiteboardAction
from app.contracts.tutor import TutorEvent
from app.domains.instructor.replies import UnusableReplyError, parse_reply, to_speech
from app.domains.tutor import personality, safety
from app.domains.tutor.engine import TurnPlan, current_unit, pace_label, pending_question
from app.domains.tutor.topics.base import Explanation, QuestionSpec, TopicPack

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
MAX_ACTIONS = 24

GESTURE = {
    "example": "point", "pause": "listen", "skip": "explain",
    "introduce": "wave", "praise_advance": "celebrate", "praise_practice": "celebrate",
    "targeted_feedback": "encourage", "hint": "think", "reteach": "explain",
    "worked_step": "encourage", "answer_question": "explain", "clarify": "listen",
    "teach": "explain", "complete": "celebrate",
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
    texts: list[str] = field(default_factory=list)
    speeches: list[str] = field(default_factory=list)
    beat: int = -1
    block: int = 0
    on_board: set[str] = field(default_factory=set)
    refs: dict[str, str] = field(default_factory=dict)  # ref -> action_id, for the whole turn

    def _event(self, payload: dict[str, Any]) -> None:
        payload = {"event_id": f"ev_{len(self.events) + 1:03d}", **payload}
        self.events.append(_EVENT.validate_python(payload).model_dump(mode="json"))

    def speak(self, text: str, speech: str, gesture: str, tone: str = "neutral") -> None:
        text, speech = text.strip(), (speech or to_speech(text)).strip()
        if not text:
            return
        self.beat += 1
        self.texts.append(text)
        self.speeches.append(speech)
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

    def explanation(self, exp: Explanation, gesture: str = "explain") -> None:
        """Split into beats: each sentence group is spoken while its board items are written."""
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
                text, speech, gesture if i == 0 else "write" if board_chunks[i] else "explain"
            )
            self.board([item for group in board_chunks[i] for item in group])

    def event(self, payload: dict[str, Any]) -> None:
        self._event(payload)


def _board_groups(board: list[dict[str, Any]]) -> list[list[dict[str, Any]]]:
    """Group each visible item with the highlights that follow it."""
    groups: list[list[dict[str, Any]]] = []
    for item in board:
        if item.get("type") == "highlight" and groups:
            groups[-1].append(item)
        else:
            groups.append([item])
    return groups


def _chunks(items: list[Any], n: int) -> list[list[Any]]:
    if n <= 0:
        return []
    out: list[list[Any]] = [[] for _ in range(n)]
    for i, item in enumerate(items):
        out[min(n - 1, i * n // max(len(items), 1))].append(item)
    return out


def _question_lead(q: QuestionSpec, fresh: bool) -> str:
    return "Your turn. " if fresh else "Back to the question. "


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


# --- Opening line ------------------------------------------------------------------------------
def offline_opening(plan: TurnPlan, state: dict[str, Any], rng: Random) -> str:
    prefs = state["prefs"]
    pid, intensity = prefs["personality"], prefs.get("intensity", 2)
    name = state.get("student_name") or "there"
    unit = current_unit(state)

    topic = state.get("topic_name") or "this topic"

    def say(situation: str, **values: str) -> str:
        return personality.line(pid, situation, rng, intensity, name=name, topic=topic, **values)

    parts: list[str] = []
    if plan.move == "introduce":
        parts += [say("greeting"), say("intro", title=_mid_sentence(unit["title"]))]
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


def _student_profile(state: dict[str, Any], memory_summary: str | None) -> str:
    lines = [f"Pace: {pace_label(state)}."]
    if memory_summary:
        lines.append(memory_summary)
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
    if plan.move == "answer_question":
        lines.append(
            f"Answer the student's latest message helpfully in at most {words} words, using "
            "the teaching notes. Keep it to one idea. Do not end with a question."
        )
    else:
        lines.append(
            f"Write ONLY your short in-character reaction, at most {words} words: react to the "
            "student, convey any facts above, and lead into what comes next. Do not explain the "
            "method in full, do not ask a question, and never state the answer to the question "
            "the student is working on. Do not write equations, numbers or calculations: the "
            "engine shows all the maths. Never contradict the judgement above."
        )
    lines.append(f'(For reference, a plain version would be: "{fallback}")')
    return "\n".join(lines)


SYSTEM_FORMAT = """\
Reply format: a JSON object with "text" (chat wording; maths as inline LaTeX between single \
dollar signs; plain text, no Markdown), "speech_text" (the same words as they should be spoken: \
plain English, equations said in words, no symbols) and "board" (always an empty list)."""


def llm_opening(
    model: Any,
    plan: TurnPlan,
    state: dict[str, Any],
    pack: TopicPack,
    student_text: str | None,
    history: list[dict[str, str]],
    fallback: str,
    memory_summary: str | None,
) -> tuple[str, str] | None:
    """Ask the model for the in-character lines. None -> use the offline wording."""
    if model is None:
        return None
    words = ANSWER_WORDS if plan.move == "answer_question" else OPENING_WORDS
    system = "\n\n".join(
        [
            "You are the voice of an adaptive one-to-one maths tutor in an online classroom. A "
            "teaching engine has already decided what happens in this turn; you decide how it "
            "sounds.",
            personality.style_prompt(_prefs_model(state), state.get("custom_clean")),
            f"Student: {state.get('student_name') or 'the student'}. "
            f"{_student_profile(state, memory_summary)}",
            _directive(plan, state, pack, fallback, words),
            SYSTEM_FORMAT,
        ]
    )
    user = student_text or "(The lesson is starting. Greet the student and introduce the idea.)"
    messages = [*history, {"role": "user", "content": user}]
    while messages and messages[0]["role"] != "user":
        messages.pop(0)
    try:
        raw = model.generate(system=system, messages=messages)
        reply = parse_reply(raw)
    except UnusableReplyError as exc:
        logger.info("Tutor opening unusable (%s); using built-in wording", exc)
        return None
    except Exception as exc:  # provider errors must never stop the lesson
        logger.warning("Tutor model unavailable (%s); using built-in wording", exc)
        return None
    text = _limit_words(_plain(reply.text), words)
    speech = _plain(reply.speech_text)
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
    pending = pending_question(state)
    forbidden = pending.forbidden if pending else []
    if safety.is_unsafe_output(text) or safety.reveals_answer(text, forbidden):
        logger.warning("Tutor opening rejected by the safety/answer guard")
        return None
    if not speech or len(speech.split()) > words * 2 or safety.is_unsafe_output(speech):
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
    "[\U0001F000-\U0001FAFF\u2600-\u27BF\u2B00-\u2BFF\uFE0F\u200D]+", flags=re.UNICODE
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
) -> Composed:
    p = personality.get(state["prefs"]["personality"])
    b = _Builder()
    fallback = offline_opening(plan, state, rng)
    rendered = llm_opening(
        model, plan, state, pack, student_text, history or [], fallback, memory_summary
    )
    opening_text, opening_speech = rendered or (fallback, to_speech(fallback))
    if plan.move == "answer_question" and rendered is None:
        unit = current_unit(state)
        opening_text = (
            f"{fallback} {pack.teaching_notes(unit['unit_id'])} If that still feels "
            "fuzzy, ask me to explain it another way."
        ).strip()
        opening_speech = to_speech(opening_text)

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
    if tone == "neutral" and state["prefs"]["personality"] in ("playful_savage", "juicy_gossip"):
        tone = "playful"
    if plan.clear_board:
        b.board([{"type": "clear"}])
    b.speak(opening_text, opening_speech, GESTURE.get(plan.move, "explain"), tone)

    if plan.intro:
        intro = getattr(pack, "intro", None)
        if callable(intro):
            b.explanation(intro(), "wave")
    if plan.skipped is not None:
        lead = "Here's how that one works, so you can see it."
        b.speak(lead, to_speech(lead), "point")
        b.explanation(plan.skipped.worked, "write")
    if plan.explain_unit:
        b.explanation(pack.explain(plan.explain_unit, state["strategy"]))
    if plan.worked and plan.demo:
        demo = plan.demo
        intro = _demo_intro(demo.prompt) if plan.move == "teach" else "Here's how that one works."
        b.speak(intro, to_speech(intro), "point")
        if plan.move == "teach":
            b.board(demo.board)
        b.explanation(demo.worked, "write")
    if plan.demo_block is not None:
        lead = "Here's an example." if plan.move != "example" else "Sure, here's another example."
        b.speak(lead, to_speech(lead), "point")
        b.explanation(plan.demo_block, "write")
    if plan.remediation is not None:
        b.explanation(plan.remediation, "point")
    if plan.hint_level and not plan.worked:
        question = pending_question(state)
        if question:
            hint = question.hints[min(plan.hint_level, 3) - 1]
            lead = (
                ""
                if plan.situation == "hint"
                else personality.line(
                    state["prefs"]["personality"], "hint", rng, state["prefs"].get("intensity", 2)
                )
            )
            b.speak(f"{lead} {hint.text}".strip(), f"{lead} {hint.speech}".strip(), "point")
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
            b.explanation(recap_block(), "celebrate")
            mastered = _mastered_line(state)
            if mastered:
                b.speak(mastered, to_speech(mastered), "celebrate", "celebrating")
        else:
            recap = _recap(state)
            b.speak(recap, to_speech(recap), "celebrate", "celebrating")

    question_id = None
    if plan.ask and state.get("pending"):
        pending = state["pending"]
        question = pending_question(state)
        assert question is not None
        lead = _question_lead(question, plan.new_question)
        b.speak(
            lead + question.prompt.replace("\n", " "),
            lead + question.prompt_speech,
            "point",
            "curious",
        )
        if plan.new_question or plan.clear_board:
            b.board(question.board)
        question_id = pending["question_id"]
        b.event({"type": "ask_question", "question": question_contract(state)})
    elif state.get("pending") and not plan.completed:
        question_id = state["pending"]["question_id"]  # paused: still waiting on this one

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
        text="\n\n".join(b.texts),
        speech_text=" ".join(b.speeches),
        whiteboard_actions=b.actions,
        events=b.events,
        rendered_by="llm" if rendered else "offline",
    )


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
    }


_LABELS: dict[str, str] = {}


def set_misconception_labels(labels: dict[str, str]) -> None:
    _LABELS.update(labels)


def _misconception_label(mid: str) -> str:
    return _LABELS.get(mid) or mid.removeprefix("misc_").replace("_", " ")


def _mid_sentence(title: str) -> str:
    """ "The speed equation" -> "the speed equation"; keeps "DNA ..." and "Newton's ..."."""
    first = title.split(" ", 1)[0]
    return title[0].lower() + title[1:] if first.lower() in {"the", "a", "an"} else title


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

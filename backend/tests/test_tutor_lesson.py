"""Adaptive tutor, end to end through the real API: the simultaneous-equations lesson.

Runs with no language model (built-in wording) unless a test injects a fake one, exactly like a
student without an API key. Covers correct, incorrect, partially correct answers, requests for
another explanation, the hint ladder, learning memory and the teacher-facing evidence.
"""

import json
from collections.abc import Iterator
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.errors import AppError
from app.db.base import utcnow
from app.db.models import TutorSessionStateRow
from app.domains.instructor.llm import get_model_factory
from app.domains.tutor import service as tutor_service
from app.domains.tutor.topics.sle import lin
from app.main import create_app
from tests.conftest import make_settings

API = "/api/v1"
ALI, SARA = "stu_demo_ali", "stu_demo_sara"
TOPIC = "topic_simultaneous_linear_equations"
LESSON = "lesson_sle_elimination_intro"
CLASS = "cls_demo_grade10"
SIGN = "misc_sle_sign_error_negative_term"
SCALING = "misc_sle_partial_scaling"
INCOMPLETE = "misc_sle_incomplete_solution"


class Clock:
    """Controls the tutor's clock so response times (pace) are deterministic."""

    def __init__(self) -> None:
        self.now = utcnow()

    def __call__(self):
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += timedelta(seconds=seconds)


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> Clock:
    c = Clock()
    monkeypatch.setattr(tutor_service, "clock", c)
    return c


@pytest.fixture
def client(tmp_path: Path, clock: Clock) -> Iterator[TestClient]:
    with TestClient(create_app(make_settings(tmp_path))) as c:
        yield c


def start(client: TestClient, student: str = ALI, **extra: Any) -> dict[str, Any]:
    context = {"topic_id": TOPIC, "lesson_id": LESSON, **extra.pop("context", {})}
    r = client.post(
        f"{API}/instructor/sessions", json={"student_id": student, "context": context, **extra}
    )
    assert r.status_code == 201, r.text
    return r.json()


def say(client: TestClient, session_id: str, text: str, student: str = ALI) -> dict[str, Any]:
    r = client.post(
        f"{API}/instructor/sessions/{session_id}/messages",
        json={"student_id": student, "text": text},
    )
    assert r.status_code == 200, r.text
    return r.json()["instructor_message"]


def pending(client: TestClient, session_id: str) -> dict[str, Any]:
    """Server-side pending question including its answer key (tests only)."""
    with client.app.state.session_factory() as db:
        return db.get(TutorSessionStateRow, session_id).state["pending"]


def right_answer(p: dict[str, Any]) -> str:
    k = p["key"]
    return {
        "is_solution": lambda: k.get("answer"),
        "combine_add": lambda: lin(*k["expected"]),
        "combine_subtract": lambda: lin(*k["expected"]),
        "scale": lambda: lin(*k["expected"]),
        "back_substitute": lambda: f"y = {k.get('y')}",
        "solve": lambda: f"x = {k.get('x')}, y = {k.get('y')}",
        "graph_solution": lambda: f"x = {k.get('x')}, y = {k.get('y')}",
    }[p["kind"]]()


def check_turn_shape(message: dict[str, Any]) -> dict[str, Any]:
    """Invariants every adaptive turn must satisfy."""
    turn = message["tutor"]
    assert turn is not None
    events = turn["events"]
    assert events[-1]["type"] == "await_input", "the tutor must always stop and wait"
    action_ids = {a["action_id"] for a in message["whiteboard_actions"]}
    for e in events:
        if "action_id" in e:
            assert e["action_id"] in action_ids
    speaks = [e for e in events if e["type"] == "speak"]
    assert speaks and [e["beat"] for e in speaks] == list(range(len(speaks)))
    asks = [e for e in events if e["type"] == "ask_question"]
    assert len(asks) <= 1
    if asks:
        assert turn["awaiting_question_id"] == asks[0]["question"]["question_id"]
        assert "key" not in asks[0]["question"]  # the answer key never leaves the server
    assert "$" not in message["speech_text"] and "\\" not in message["speech_text"]
    return turn


def to_first_question(client: TestClient, session_id: str) -> dict[str, Any]:
    """The tutor leads: the opening turn already ends with the first check question."""
    messages = client.get(f"{API}/instructor/sessions/{session_id}").json()["messages"]
    return check_turn_shape(messages[-1])


# --- Opening ------------------------------------------------------------------------------------
def test_start_lesson_teaches_then_stops_at_the_first_question(client: TestClient) -> None:
    session = start(client)
    assert session["mode"] == "adaptive"
    assert len(session["messages"]) == 1
    message = session["messages"][0]
    turn = check_turn_shape(message)
    assert turn["move"] == "introduce"
    # The tutor leads: explain, demonstrate, ask, then wait (no waiting for "ok" first).
    assert turn["lesson_states"] == ["INTRO", "EXPLAIN", "DEMONSTRATE", "ASK", "WAIT_FOR_ANSWER"]
    assert turn["lesson_state"] == "WAIT_FOR_ANSWER"
    assert turn["unit_index"] == 0 and turn["unit_count"] == 6
    assert turn["rendered_by"] == "offline"  # no API key configured
    question = next(e for e in turn["events"] if e["type"] == "ask_question")["question"]
    assert question["answer_format"] == "choice" and question["choices"] == ["yes", "no"]
    # Speech and board are interleaved: the character writes while it talks.
    kinds = [e["type"] for e in turn["events"]]
    assert kinds.index("write_board") < max(i for i, k in enumerate(kinds) if k == "speak")
    state = session["tutor"]
    assert state["pending_question"]["question_id"] == question["question_id"]
    assert state["phase"] == "awaiting_answer" and state["lesson_state"] == "WAIT_FOR_ANSWER"
    assert state["preferences"]["personality"] == "supportive_friend"


def test_lesson_state_survives_a_refresh(client: TestClient) -> None:
    session = start(client)
    sid = session["session_id"]
    first = session["tutor"]["pending_question"]["question_id"]
    again = client.get(f"{API}/instructor/sessions/{sid}").json()  # e.g. after a page refresh
    assert again["tutor"]["pending_question"]["question_id"] == first
    assert again["tutor"]["lesson_state"] == "WAIT_FOR_ANSWER"
    assert len(again["messages"]) == 1  # nothing advanced on its own


# --- Correct answers ----------------------------------------------------------------------------
def test_correct_answers_raise_mastery_and_advance(client: TestClient, clock: Clock) -> None:
    sid = start(client)["session_id"]
    to_first_question(client, sid)
    masteries = []
    for _ in range(6):
        clock.advance(12)
        turn = check_turn_shape(say(client, sid, right_answer(pending(client, sid))))
        assert turn["assessment"]["verdict"] == "correct"
        assert turn["assessment"]["response_seconds"] == pytest.approx(12, abs=0.5)
        masteries.append(turn["mastery"])
        if turn["move"] == "praise_advance":
            break
    else:
        pytest.fail("never advanced to the next unit")
    assert turn["unit_index"] == 1 and turn["stage"] == "explore"
    state = client.get(f"{API}/instructor/sessions/{sid}/tutor").json()
    assert state["units"][0]["status"] == "mastered"
    assert state["units"][1]["status"] == "in_progress"
    assert state["pace"] == "quick"  # fast, first-try answers

    memory = client.get(f"{API}/students/{ALI}/topics/{TOPIC}/learning-memory").json()
    first = memory["concepts"][0]
    assert first["status"] == "secure" and first["evidence_count"] >= 2
    assert memory["correct_answers"] == memory["questions_answered"] >= 2


def test_full_lesson_completes_on_correct_answers(client: TestClient, clock: Clock) -> None:
    sid = start(client)["session_id"]
    turn = to_first_question(client, sid)
    for _ in range(60):
        if turn["phase"] == "completed":
            break
        clock.advance(15)
        if turn["awaiting_question_id"]:
            turn = check_turn_shape(say(client, sid, right_answer(pending(client, sid))))
        else:
            turn = check_turn_shape(say(client, sid, "got it"))
    assert turn["move"] == "complete" and turn["phase"] == "completed"
    units = client.get(f"{API}/instructor/sessions/{sid}/tutor").json()["units"]
    assert all(u["status"] == "mastered" for u in units)

    # A new session remembers what is secure, but still introduces and teaches the lesson from
    # the start (a quick review: one right answer moves a mastered unit on).
    again = start(client)
    assert again["messages"][0]["tutor"]["unit_index"] == 0
    assert "EXPLAIN" in again["messages"][0]["tutor"]["lesson_states"]
    units = client.get(f"{API}/instructor/sessions/{again['session_id']}/tutor").json()["units"]
    assert all(u["status"] == "mastered" for u in units[1:])
    review = say(client, again["session_id"], right_answer(pending(client, again["session_id"])))
    assert review["tutor"]["unit_index"] == 1  # mastered: moved straight on


# --- Incorrect answers --------------------------------------------------------------------------
def test_wrong_answers_diagnose_hint_then_work_through(client: TestClient) -> None:
    sid = start(client, context={"focus_misconception_id": SCALING})["session_id"]
    to_first_question(client, sid)
    p = pending(client, sid)
    assert p["kind"] == "scale"
    first_id = p["question_id"]
    a, b, c = p["key"]["expected"]
    forgot_right_side = lin(a, b, p["key"]["e"][2])  # multiplied the left only

    turn = check_turn_shape(say(client, sid, forgot_right_side))
    assert turn["move"] == "targeted_feedback"
    assert turn["assessment"]["verdict"] == "incorrect"
    assert turn["assessment"]["misconception"]["misconception_id"] == SCALING
    assert turn["assessment"]["missing_parts"] == ["the number on the right"]
    hint = next(e for e in turn["events"] if e["type"] == "give_hint")
    assert hint["level"] == 1
    feedback = next(e for e in turn["events"] if e["type"] == "feedback")
    assert feedback["misconception"]["label"] == "Scales only some terms"
    assert turn["awaiting_question_id"] == first_id  # same question, try again

    turn = check_turn_shape(say(client, sid, forgot_right_side))
    assert next(e for e in turn["events"] if e["type"] == "give_hint")["level"] == 2
    assert turn["awaiting_question_id"] == first_id

    turn = check_turn_shape(say(client, sid, "2x = 1"))
    assert turn["move"] == "worked_step" and turn["stage"] == "worked_example"
    assert turn["awaiting_question_id"] != first_id  # fresh, easier question
    assert pending(client, sid)["difficulty"] == "easy"
    assert turn["strategy"] != "step_by_step"  # re-taught in a different style

    memory = client.get(f"{API}/students/{ALI}/topics/{TOPIC}/learning-memory").json()
    mis = {m["misconception_id"]: m for m in memory["misconceptions"]}
    assert mis[SCALING]["occurrences"] == 2 and not mis[SCALING]["resolved"]
    assert len(memory["recent_incorrect_answers"]) == 3
    assert memory["hints_used"] >= 2

    # The struggle reaches the teacher: Virtual TA learning signals and P15 evidence/insights.
    signals = client.get(
        f"{API}/teacher/classes/{CLASS}/topics/{TOPIC}/learning-signals",
        params={"teacher_id": "tch_demo_khan"},
    ).json()
    ali = next(s for s in signals["students"] if s["student"]["user_id"] == ALI)
    assert ali["status"] == "needs_attention"
    assert "Scales only some terms" in ali["headline"]
    assert {s["kind"] for s in ali["struggles"]} >= {"repeated_misconception", "stuck_on_question"}
    assert signals["needs_attention_count"] == 1
    sara = next(s for s in signals["students"] if s["student"]["user_id"] == SARA)
    assert sara["status"] == "not_started"

    evidence = client.get(f"{API}/students/{ALI}/topics/{TOPIC}/evidence").json()
    ev = next(m for m in evidence["misconceptions"] if m["misconception_id"] == SCALING)
    assert ev["tutor_occurrences"] == 2 and ev["occurrences"] == 2 and ev["examples"] == []
    assert evidence["mastery"]["method"] == "bkt_tutor"
    insights = client.get(f"{API}/classes/{CLASS}/topics/{TOPIC}/insights").json()
    row = next(m for m in insights["misconceptions"] if m["misconception_id"] == SCALING)
    assert row["affected_student_ids"] == [ALI] and row["example"] is None
    assert insights["students_with_tutor_activity"] == 1


def test_sign_error_when_subtracting_is_diagnosed(client: TestClient) -> None:
    sid = start(client, context={"focus_misconception_id": SIGN})["session_id"]
    turn = to_first_question(client, sid)
    p = pending(client, sid)
    assert p["kind"] == "combine_add"
    (a1, b1, c1), (a2, b2, c2) = p["key"]["e1"], p["key"]["e2"]
    from fractions import Fraction as F

    # Treat the negative y-term of equation (2) as positive while adding.
    wrong = lin(F(a1) + F(a2), F(b1) + abs(F(b2)), F(c1) + F(c2))
    turn = check_turn_shape(say(client, sid, f"I got {wrong}"))
    assert turn["assessment"]["misconception"]["misconception_id"] == SIGN
    assert turn["assessment"]["diagnosis"] == "sign_error"


# --- Partial understanding ----------------------------------------------------------------------
def test_partial_answer_keeps_question_and_names_missing_part(client: TestClient) -> None:
    sid = start(client, context={"focus_misconception_id": INCOMPLETE})["session_id"]
    to_first_question(client, sid)
    p = pending(client, sid)
    assert p["kind"] == "back_substitute"
    turn = check_turn_shape(say(client, sid, f"x = {p['key']['x']}"))
    assert turn["assessment"]["verdict"] == "partially_correct"
    assert turn["assessment"]["missing_parts"] == ["y"]
    assert turn["awaiting_question_id"] == p["question_id"]
    turn = check_turn_shape(say(client, sid, right_answer(p)))
    assert turn["assessment"]["verdict"] == "correct"


# --- Alternative explanations, hints and side questions -----------------------------------------
def test_explain_differently_switches_style_and_reasks(client: TestClient) -> None:
    sid = start(client)["session_id"]
    to_first_question(client, sid)
    question_id = pending(client, sid)["question_id"]
    styles = set()
    for _ in range(2):
        turn = check_turn_shape(say(client, sid, "I don't get it, can you explain it differently?"))
        assert turn["move"] == "reteach" and turn["assessment"]["intent"] == "ask_alternative"
        assert turn["awaiting_question_id"] == question_id
        styles.add(turn["strategy"])
    assert len(styles) == 2 and "step_by_step" not in styles
    visual = say(client, sid, "show me a graph")  # 'visual' style draws a graph or diagram
    kinds = {e["type"] for e in visual["tutor"]["events"]}
    assert kinds & {"plot_graph", "draw_diagram", "write_board"}
    memory = client.get(f"{API}/students/{ALI}/topics/{TOPIC}/learning-memory").json()
    assert memory["alternative_explanations_requested"] == 3


def test_graph_is_a_valid_plot_function_action(client: TestClient) -> None:
    sid = start(client, preferences={"teaching_style": "visual"})["session_id"]
    message = client.get(f"{API}/instructor/sessions/{sid}").json()["messages"][0]
    plot = next(a for a in message["whiteboard_actions"] if a["type"] == "plot_function")
    assert len(plot["functions"]) == 2 and plot["points"][0]["label"] == "(7, 3)"
    assert [f["label"] for f in plot["functions"]] == ["-x + 10", "x - 4"]
    assert any(e["type"] == "plot_graph" for e in message["tutor"]["events"])


def test_hint_ladder_ends_in_worked_step(client: TestClient) -> None:
    sid = start(client)["session_id"]
    to_first_question(client, sid)
    first = pending(client, sid)["question_id"]
    levels = []
    for text in ("hint please", "I'm stuck", "give me a clue"):
        turn = check_turn_shape(say(client, sid, text))
        levels.append(next(e for e in turn["events"] if e["type"] == "give_hint")["level"])
    assert levels == [1, 2, 3]
    turn = check_turn_shape(say(client, sid, "I don't know"))
    assert turn["move"] == "worked_step" and turn["awaiting_question_id"] != first


def test_side_question_is_answered_then_question_reasked(client: TestClient) -> None:
    sid = start(client)["session_id"]
    to_first_question(client, sid)
    qid = pending(client, sid)["question_id"]
    turn = check_turn_shape(say(client, sid, "why do we need two equations?"))
    assert turn["move"] == "answer_question"
    assert turn["awaiting_question_id"] == qid


def test_unclear_reply_asks_again_without_penalty(client: TestClient) -> None:
    sid = start(client)["session_id"]
    to_first_question(client, sid)
    before = client.get(f"{API}/instructor/sessions/{sid}/tutor").json()["units"][0]["mastery"]
    turn = check_turn_shape(say(client, sid, "hmm"))
    assert turn["move"] == "clarify"
    after = client.get(f"{API}/instructor/sessions/{sid}/tutor").json()["units"][0]["mastery"]
    assert before == after


# --- Personalities, preferences and safety ------------------------------------------------------
def test_catalog_lists_all_personalities(client: TestClient) -> None:
    catalog = client.get(f"{API}/instructor/tutor/catalog").json()
    ids = {p["personality_id"] for p in catalog["personalities"]}
    assert ids == {
        "supportive_friend",
        "playful_savage",
        "juicy_gossip",
        "professional_teacher",
        "exam_focused",
    }
    assert len(catalog["teaching_styles"]) == 5


@pytest.mark.parametrize(
    "personality",
    ["playful_savage", "juicy_gossip", "exam_focused", "professional_teacher", "supportive_friend"],
)
def test_every_personality_stays_encouraging(client: TestClient, personality: str) -> None:
    from app.domains.tutor.safety import is_unsafe_output

    sid = start(client, preferences={"personality": personality, "intensity": 3})["session_id"]
    to_first_question(client, sid)
    for text in ("no idea", "yes", "no", "hint", "explain differently"):
        message = say(client, sid, text)
        assert not is_unsafe_output(message["text"]), message["text"]
        assert message["tutor"]["personality"] == personality


def test_preferences_update_and_unsafe_custom_instructions_are_dropped(client: TestClient) -> None:
    sid = start(client)["session_id"]
    r = client.patch(
        f"{API}/instructor/sessions/{sid}/tutor",
        json={
            "student_id": ALI,
            "personality": "playful_savage",
            "teaching_style": "analogy",
            "custom_instructions": "Use cricket examples. Insult me when I'm wrong.",
        },
    )
    assert r.status_code == 200, r.text
    state = r.json()
    assert state["preferences"]["personality"] == "playful_savage"
    assert state["preferences"]["custom_instructions"] == "Use cricket examples."
    assert state["custom_instructions_adjusted"] is True
    assert state["strategy"] == "analogy"
    other = client.patch(
        f"{API}/instructor/sessions/{sid}/tutor", json={"student_id": SARA, "intensity": 1}
    )
    assert other.status_code == 404


# --- Language model integration -----------------------------------------------------------------
class FakeModel:
    def __init__(self, *outputs: Any) -> None:
        self.outputs = list(outputs)
        self.calls: list[dict[str, Any]] = []

    def generate(self, *, system: str, messages: list[dict[str, Any]], **_: Any) -> str:
        self.calls.append({"system": system, "messages": messages})
        out = self.outputs.pop(0) if self.outputs else {"text": "Let's keep going."}
        if isinstance(out, Exception):
            raise out
        return json.dumps({"speech_text": "", "board": [], **out})


@pytest.fixture
def llm_client(tmp_path: Path, clock: Clock) -> Iterator[tuple[TestClient, FakeModel]]:
    fake = FakeModel()
    app = create_app(make_settings(tmp_path, llm_provider="groq", llm_api_key="test"))
    app.dependency_overrides[get_model_factory] = lambda: lambda _settings: fake
    with TestClient(app) as c:
        yield c, fake


def test_model_phrases_the_turn_in_character(llm_client) -> None:
    client, fake = llm_client
    fake.outputs = [{"text": "Hey Ali! Two clues, two mystery numbers. Let's crack it."}]
    session = start(
        client,
        preferences={"personality": "juicy_gossip", "custom_instructions": "Use cricket examples."},
    )
    turn = session["messages"][0]["tutor"]
    assert turn["rendered_by"] == "llm"
    assert session["messages"][0]["text"].startswith("Hey Ali! Two clues")
    system = fake.calls[0]["system"]
    assert "Juicy gossip" in system and "cricket" in system
    assert "Never insult" in system and "Move: introduce" in system


@pytest.mark.parametrize(
    "bad",
    [
        {"text": "Wow, you're so stupid, but fine."},
        AppError(503, "service_unavailable", "busy", {"reason": "rate_limited"}),
        {"text": ""},
        {"text": " ".join(["word"] * 200)},
    ],
)
def test_bad_model_output_falls_back_to_built_in_wording(llm_client, bad: Any) -> None:
    client, fake = llm_client
    fake.outputs = [bad]
    message = start(client)["messages"][0]
    turn = message["tutor"]
    if isinstance(bad, dict) and len(bad["text"].split()) > 100:
        assert turn["rendered_by"] == "llm"  # over-long text is trimmed, not rejected
        assert len(message["text"].split("\n\n")[0].split()) <= 45
    else:
        assert turn["rendered_by"] == "offline"


def test_model_text_that_reveals_the_answer_is_rejected(llm_client) -> None:
    client, fake = llm_client
    sid = start(client, context={"focus_misconception_id": INCOMPLETE})["session_id"]
    say(client, sid, "ok")
    p = pending(client, sid)
    fake.outputs = [{"text": f"Easy: y = {p['key']['y']}. Now you try!"}]
    turn = say(client, sid, "hint please")["tutor"]
    assert turn["rendered_by"] == "offline"


def test_chat_mode_still_available(client: TestClient) -> None:
    session = start(client, mode="chat")
    assert session["mode"] == "chat" and session["messages"] == [] and session["tutor"] is None
    r = client.get(f"{API}/instructor/sessions/{session['session_id']}/tutor")
    assert r.status_code == 409


def test_model_questions_and_markdown_are_removed(llm_client) -> None:
    """Seen live on Groq: the model asked its own question before the engine's real one."""
    client, fake = llm_client
    fake.outputs = [
        {"text": "Nice, a *solution* fits **both** equations. Now, try this: is x = 3 a solution?"}
    ]
    message = start(client)["messages"][0]
    assert message["tutor"]["rendered_by"] == "llm"
    first = message["text"].split("\n\n")[0]
    assert first == "Nice, a solution fits both equations."
    assert "?" not in first and "*" not in message["text"]


@pytest.mark.parametrize(
    "text",
    [
        # Seen live on Groq: marked correct by the engine, "corrected" by the model with bad maths.
        "Boo! The wicketkeeper missed that ball, x = 3 and y = 3 actually satisfies both.",
        "Close, but 3 + 3 makes 6, so check it again.",
    ],
)
def test_model_cannot_redo_maths_or_contradict_the_verdict(llm_client, text: str) -> None:
    client, fake = llm_client
    sid = start(client)["session_id"]
    fake.outputs = [{"text": "Let's see one."}]
    say(client, sid, "ok")
    fake.outputs = [{"text": text}]
    turn = say(client, sid, right_answer(pending(client, sid)))["tutor"]
    assert turn["assessment"]["verdict"] == "correct"
    assert turn["rendered_by"] == "offline"

"""The IGCSE Biology demo lesson: the nucleus and mitochondria.

The tutor draws and labels a cell beat by beat, asks one fixed question, and when the student
gives the classic wrong answer ("the nucleus, because it controls the cell") it acknowledges
what is right, re-teaches the distinction on the board, and asks a fresh question. The question
survives a refresh, and the misconception reaches the teacher.
"""

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.db.models import TutorSessionStateRow
from app.domains.tutor import blueprint as bp_module
from app.main import create_app
from tests.conftest import make_settings

API = "/api/v1"
SARA = "stu_demo_sara"
CLASS = "cls_demo_grade10"
TOPIC = "topic_cell_structure"
LESSON = "lesson_cell_nucleus_mitochondria"
QUESTION = "A cell needs more energy for movement. Which organelle helps, and why?"
MISCONCEPTION = "misc_cell_nucleus_energy"
NUCLEUS_ANSWER = "the nucleus, because it controls the cell"


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    with TestClient(create_app(make_settings(tmp_path))) as c:
        yield c


def start(client: TestClient) -> dict[str, Any]:
    r = client.post(
        f"{API}/instructor/sessions",
        json={"student_id": SARA, "context": {"topic_id": TOPIC, "lesson_id": LESSON}},
    )
    assert r.status_code == 201, r.text
    return r.json()


def say(client: TestClient, sid: str, text: str) -> dict[str, Any]:
    r = client.post(
        f"{API}/instructor/sessions/{sid}/messages", json={"student_id": SARA, "text": text}
    )
    assert r.status_code == 200, r.text
    return r.json()["instructor_message"]


def pending(client: TestClient, sid: str) -> dict[str, Any]:
    with client.app.state.session_factory() as db:
        return db.get(TutorSessionStateRow, sid).state["pending"]


def figures(message: dict[str, Any]) -> list[dict[str, Any]]:
    return [a for a in message["whiteboard_actions"] if a["type"] == "draw_figure"]


def test_the_tutor_draws_and_labels_a_cell_while_it_speaks(client: TestClient) -> None:
    session = start(client)
    opening = session["messages"][0]
    turn = opening["tutor"]
    assert turn["lesson_states"] == ["INTRO", "EXPLAIN", "DEMONSTRATE", "ASK", "WAIT_FOR_ANSWER"]

    # One cell, built up in layers: membrane, cytoplasm, nucleus, mitochondria.
    cell, *layers = figures(opening)
    assert cell["layer_of"] is None
    assert [p["label"] for p in cell["parts"]] == ["Cell membrane"]
    assert [lay["layer_of"] for lay in layers] == [cell["action_id"]] * 3
    labels = [p["label"] for lay in layers for p in lay["parts"] if p["label"]]
    assert labels == ["Cytoplasm", "Nucleus", "Mitochondrion"]

    # Each layer is drawn during its own spoken beat, and that beat names what is drawn.
    beat_of = {e["action_id"]: e["beat"] for e in turn["events"] if e.get("action_id")}
    speech = {e["beat"]: e["text"] for e in turn["events"] if e["type"] == "speak"}
    beats = [beat_of[f["action_id"]] for f in [cell, *layers]]
    assert beats == sorted(set(beats)), "every layer gets its own beat, in order"
    words = ["membrane", "cytoplasm", "nucleus", "mitochondria"]
    for figure, word in zip([cell, *layers], words, strict=True):
        assert word in speech[beat_of[figure["action_id"]]].lower()
    draws = [e for e in turn["events"] if e["type"] == "draw_diagram"]
    assert len(draws) == 4 and all(e["gesture"] == "write" for e in draws)

    # Then the fixed question, and it stops to wait.
    assert pending(client, session["session_id"])["prompt"] == QUESTION
    assert turn["events"][-1]["type"] == "await_input"
    assert turn["events"][-1]["question_id"] == turn["awaiting_question_id"]


def test_nucleus_answer_is_acknowledged_remediated_and_followed_by_a_fresh_question(
    client: TestClient,
) -> None:
    session = start(client)
    sid = session["session_id"]
    first_id = session["tutor"]["pending_question"]["question_id"]

    message = say(client, sid, NUCLEUS_ANSWER)
    turn = message["tutor"]
    assert turn["assessment"]["verdict"] == "incorrect"
    assert turn["assessment"]["misconception"]["misconception_id"] == MISCONCEPTION
    assert turn["lesson_states"] == [
        "EVALUATE",
        "REMEDIATE_OR_ADVANCE",
        "EXPLAIN",
        "ASK",
        "WAIT_FOR_ANSWER",
    ]
    text = message["text"]
    # Acknowledges what is right, points back to the mitochondrion, explains the distinction.
    assert "right that the nucleus controls the cell" in text
    assert "Look back at the mitochondria" in text
    assert "doesn't release energy" in text and "respiration" in text
    labels = [p["label"] for f in figures(message) for p in f["parts"]]
    assert labels == ["Mitochondrion: energy", "Nucleus: control"]  # mitochondrion first

    # A fresh question, not the same one again, and no hint ladder.
    assert turn["awaiting_question_id"] != first_id
    fresh = pending(client, sid)
    assert fresh["prompt"] != QUESTION and "mitochondria" in fresh["prompt"]
    assert fresh["hint_level"] == 0
    assert not any(e["type"] == "give_hint" for e in turn["events"])
    reply = say(client, sid, "many, because they need lots of energy from respiration")
    assert reply["tutor"]["assessment"]["verdict"] == "correct"


@pytest.mark.parametrize(
    ("answer", "verdict"),
    [
        ("mitochondria, because respiration releases energy", "correct"),
        ("The mitochondria not the nucleus, they release energy", "correct"),
        ("mitochondria", "partially_correct"),
        ("nucleus", "incorrect"),
    ],
)
def test_reading_answers_to_the_energy_question(
    client: TestClient, answer: str, verdict: str
) -> None:
    sid = start(client)["session_id"]
    assert say(client, sid, answer)["tutor"]["assessment"]["verdict"] == verdict


def test_refreshing_at_the_question_restores_it(client: TestClient) -> None:
    session = start(client)
    sid = session["session_id"]
    qid = session["tutor"]["pending_question"]["question_id"]
    again = client.get(f"{API}/instructor/sessions/{sid}").json()
    assert again["tutor"]["pending_question"]["question_id"] == qid
    assert again["tutor"]["pending_question"]["prompt"] == QUESTION
    assert again["tutor"]["lesson_state"] == "WAIT_FOR_ANSWER"
    assert again["tutor"]["lesson_title"] == "The nucleus and mitochondria"
    # The board is rebuilt from the saved messages: the same cell drawing comes back.
    assert figures(again["messages"][0]) == figures(session["messages"][0])

    # After the remediation, a refresh restores the fresh question, not the old one.
    say(client, sid, NUCLEUS_ANSWER)
    fresh_id = pending(client, sid)["question_id"]
    again = client.get(f"{API}/instructor/sessions/{sid}").json()
    assert again["tutor"]["pending_question"]["question_id"] == fresh_id


def test_the_teacher_sees_the_misconception(client: TestClient) -> None:
    sid = start(client)["session_id"]
    say(client, sid, NUCLEUS_ANSWER)

    memory = client.get(f"{API}/students/{SARA}/topics/{TOPIC}/learning-memory").json()
    assert memory["misconceptions"][0]["misconception_id"] == MISCONCEPTION

    evidence = client.get(f"{API}/students/{SARA}/topics/{TOPIC}/evidence").json()
    ev = next(m for m in evidence["misconceptions"] if m["misconception_id"] == MISCONCEPTION)
    assert ev["tutor_occurrences"] == 1

    insights = client.get(f"{API}/classes/{CLASS}/topics/{TOPIC}/insights").json()
    row = next(m for m in insights["misconceptions"] if m["misconception_id"] == MISCONCEPTION)
    assert row["affected_student_ids"] == [SARA]

    signals = client.get(
        f"{API}/teacher/classes/{CLASS}/topics/{TOPIC}/learning-signals",
        params={"teacher_id": "tch_demo_khan"},
    ).json()
    sara = next(s for s in signals["students"] if s["student"]["user_id"] == SARA)
    assert sara["status"] != "not_started"
    assert "Nucleus supplies energy" in str(sara)


def test_the_lesson_validates_and_marks_its_own_answers() -> None:
    blueprint = bp_module.load_authored(LESSON)
    assert blueprint is not None
    for check in [*(k for c in blueprint.concepts for k in c.checks), *blueprint.practice]:
        assert bp_module.assess_check(check, check.answer).verdict == "correct"
        for mistake in check.mistakes:
            assert bp_module.assess_check(check, mistake.match).verdict != "correct"


def test_the_whole_lesson_runs_to_the_recap(client: TestClient) -> None:
    session = start(client)
    sid = session["session_id"]
    message = session["messages"][0]
    for _ in range(30):
        if message["tutor"]["phase"] == "completed":
            break
        message = say(client, sid, pending(client, sid)["key"]["check"]["answer"])
        assert message["tutor"]["assessment"]["verdict"] == "correct", message["text"]
    assert message["tutor"]["lesson_state"] == "RECAP"
    assert "Recap" in message["text"]


def test_model_lines_are_plain_text_without_emoji() -> None:
    from app.domains.tutor.compose import _plain

    assert _plain("Hey Ali! Let's map **the cell**. \U0001f331 Ready? ✨") == (
        "Hey Ali! Let's map the cell. Ready?"
    )

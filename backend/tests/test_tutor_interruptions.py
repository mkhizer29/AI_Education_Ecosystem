"""FYP-21: the student interrupts the tutor mid-speech.

The tutor stops (in the browser), deals with the interruption, and the classroom carries on with
the interrupted turn from the beat that was cut, never replaying what was already heard. Cut-ins
that change the lesson (an answer to a question already asked, "explain it differently") are
handled normally and the old turn is not resumed. Stale or impossible interruptions are ignored.
"""

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.db.models import TutorLearningEventRow, TutorSessionStateRow
from app.domains.tutor import compose, delivery
from app.domains.tutor.blueprint import BlueprintPack, load_authored
from app.main import create_app
from tests.conftest import make_settings

API = "/api/v1"
SARA = "stu_demo_sara"
CELL = {"topic_id": "topic_cell_structure", "lesson_id": "lesson_cell_nucleus_mitochondria"}


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    with TestClient(create_app(make_settings(tmp_path))) as c:
        yield c


def start(client: TestClient, pid: str = "supportive_friend") -> dict[str, Any]:
    r = client.post(
        f"{API}/instructor/sessions",
        json={"student_id": SARA, "context": CELL, "preferences": {"personality": pid}},
    )
    assert r.status_code == 201, r.text
    return r.json()


def cut_in(client: TestClient, sid: str, text: str, message_id: str, beat: int) -> dict[str, Any]:
    r = client.post(
        f"{API}/instructor/sessions/{sid}/messages",
        json={
            "student_id": SARA,
            "text": text,
            "input_mode": "voice",
            "interruption": {"message_id": message_id, "beat": beat},
        },
    )
    assert r.status_code == 200, r.text
    return r.json()["instructor_message"]


def ask_beat(message: dict[str, Any]) -> int:
    """The beat in which the turn asks its question."""
    last = 0
    for e in message["tutor"]["events"]:
        if e["type"] == "speak":
            last = e["beat"]
        if e["type"] == "ask_question":
            return last
    raise AssertionError("no question")


def pending_id(client: TestClient, sid: str) -> str:
    with client.app.state.session_factory() as db:
        return db.get(TutorSessionStateRow, sid).state["pending"]["question_id"]


def test_a_question_mid_explanation_is_answered_then_the_explanation_carries_on(
    client: TestClient,
) -> None:
    session = start(client)
    sid, first = session["session_id"], session["messages"][0]
    question = pending_id(client, sid)
    reply = cut_in(client, sid, "wait, what is DNA?", first["message_id"], 4)
    turn = reply["tutor"]
    assert turn["move"] == "answer_question"
    assert turn["interruption"] == {"message_id": first["message_id"], "beat": 4}
    assert turn["resumes"] == {"message_id": first["message_id"], "beat": 4}
    assert not any(e["type"] == "ask_question" for e in turn["events"]), "asked later, in order"
    assert turn["assessment"]["verdict"] is None, "a side question is never marked"
    said = [e["text"] for e in turn["events"] if e["type"] == "speak"]
    assert "DNA" in said[0] and "genetic material" in said[0]
    assert said[-1] in delivery.get("supportive_friend").leads["resume"]
    assert pending_id(client, sid) == question, "the same question is still to come"


def test_nothing_said_before_the_question_is_heard_is_marked_as_an_answer(
    client: TestClient,
) -> None:
    session = start(client)
    sid, first = session["session_id"], session["messages"][0]
    reply = cut_in(client, sid, "the nucleus", first["message_id"], 2)
    assert reply["tutor"]["resumes"] is not None
    assert reply["tutor"]["assessment"]["verdict"] is None


@pytest.mark.parametrize(("text", "pace"), [("slow down please", "slower"), ("faster", "faster")])
def test_a_pace_change_mid_explanation_applies_and_the_turn_carries_on(
    client: TestClient, text: str, pace: str
) -> None:
    session = start(client)
    sid, first = session["session_id"], session["messages"][0]
    reply = cut_in(client, sid, text, first["message_id"], 3)
    assert reply["tutor"]["move"] == "resume" and reply["tutor"]["resumes"]["beat"] == 3
    prefs = client.get(f"{API}/instructor/sessions/{sid}/tutor").json()["preferences"]
    assert prefs["pace"] == pace


def test_once_the_question_was_heard_an_answer_is_marked_and_nothing_stale_resumes(
    client: TestClient,
) -> None:
    session = start(client)
    sid, first = session["session_id"], session["messages"][0]
    reply = cut_in(client, sid, "the nucleus", first["message_id"], ask_beat(first))
    assert reply["tutor"]["assessment"]["verdict"] == "incorrect"
    assert reply["tutor"]["resumes"] is None


def test_asking_for_another_explanation_replaces_the_interrupted_one(client: TestClient) -> None:
    session = start(client)
    sid, first = session["session_id"], session["messages"][0]
    reply = cut_in(client, sid, "can you explain it differently", first["message_id"], 3)
    assert reply["tutor"]["move"] == "reteach" and reply["tutor"]["resumes"] is None


def test_cutting_in_again_keeps_the_place_in_the_original_turn(client: TestClient) -> None:
    session = start(client)
    sid, first = session["session_id"], session["messages"][0]
    original = first["message_id"]
    side = cut_in(client, sid, "what is cytoplasm?", original, 3)
    # Interrupting the side answer itself: the original turn is still owed from beat 3.
    again = cut_in(client, sid, "ok", side["message_id"], 0)
    assert again["tutor"]["resumes"] == {"message_id": original, "beat": 3}
    # The classroom carries on with the original turn; the student cuts in at beat 5 of it.
    later = cut_in(client, sid, "why glucose?", original, 5)
    assert later["tutor"]["resumes"] == {"message_id": original, "beat": 5}


def test_stale_or_impossible_interruptions_are_ignored(client: TestClient) -> None:
    session = start(client)
    sid, first = session["session_id"], session["messages"][0]
    beyond = cut_in(client, sid, "what is DNA?", first["message_id"], 150)
    assert beyond["tutor"]["interruption"] is None and beyond["tutor"]["resumes"] is None
    # The lesson moves on; an interruption naming the first turn is now stale.
    cut_in(client, sid, "the nucleus", first["message_id"], ask_beat(first))
    old = cut_in(client, sid, "what is DNA?", first["message_id"], 2)
    assert old["tutor"]["interruption"] is None and old["tutor"]["resumes"] is None
    bad = client.post(
        f"{API}/instructor/sessions/{sid}/messages",
        json={"student_id": SARA, "text": "hi", "interruption": {"message_id": "x", "beat": -1}},
    )
    assert bad.status_code == 422


def test_interruptions_are_recorded_for_the_teacher_and_the_transcript(client: TestClient) -> None:
    session = start(client)
    sid, first = session["session_id"], session["messages"][0]
    cut_in(client, sid, "what is DNA?", first["message_id"], 4)
    with client.app.state.session_factory() as db:
        kinds = [e.kind for e in db.query(TutorLearningEventRow).filter_by(session_id=sid)]
    assert "interruption" in kinds
    restored = client.get(f"{API}/instructor/sessions/{sid}").json()
    assert restored["messages"][1]["input_mode"] == "voice"
    assert restored["messages"][2]["tutor"]["resumes"]["beat"] == 4


@pytest.mark.parametrize("pid", list(delivery.DELIVERY))
def test_every_personality_leads_back_in_its_own_words(client: TestClient, pid: str) -> None:
    session = start(client, pid)
    sid, first = session["session_id"], session["messages"][0]
    reply = cut_in(client, sid, "hold on, what is glucose?", first["message_id"], 4)
    said = [e["text"] for e in reply["tutor"]["events"] if e["type"] == "speak"]
    assert said[-1] in delivery.get(pid).leads["resume"]


def test_side_answers_come_from_the_lesson_or_not_at_all() -> None:
    pack = BlueprintPack(load_authored("lesson_cell_nucleus_mitochondria"))
    assert "respiration" in (compose.offline_answer(pack, "what do mitochondria do?") or "")
    assert compose.offline_answer(pack, "what is a volcano?") is None
    assert compose.offline_answer(pack, "what is it?") is None

"""FYP-25: voice, typed text, answer widgets and board marks in one lesson.

Every input is recorded as the same `StudentAction` (modality, intent, timestamps, structure),
and the tutor's language model receives that object. A board mark is only taken to point at an
item when the browser was sure enough; otherwise the tutor asks, and nothing is guessed or marked.
"""

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.db.models import TutorSessionStateRow
from app.domains.instructor.llm import get_model_factory
from app.main import create_app
from tests.conftest import make_settings

API = "/api/v1"
SARA, ALI = "stu_demo_sara", "stu_demo_ali"
CELL = {"topic_id": "topic_cell_structure", "lesson_id": "lesson_cell_nucleus_mitochondria"}


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    with TestClient(create_app(make_settings(tmp_path))) as c:
        yield c


def start(client: TestClient) -> tuple[str, dict[str, Any]]:
    r = client.post(f"{API}/instructor/sessions", json={"student_id": SARA, "context": CELL})
    assert r.status_code == 201, r.text
    return r.json()["session_id"], r.json()["messages"][0]


def send(client: TestClient, sid: str, text: str, **extra: Any) -> dict[str, Any]:
    r = client.post(
        f"{API}/instructor/sessions/{sid}/messages",
        json={"student_id": SARA, "text": text, **extra},
    )
    assert r.status_code == 200, r.text
    return r.json()["instructor_message"]


def actions(client: TestClient, sid: str, student: str = SARA) -> list[dict[str, Any]]:
    r = client.get(f"{API}/instructor/sessions/{sid}/actions", params={"student_id": student})
    assert r.status_code == 200, r.text
    return r.json()["actions"]


def item(message: dict[str, Any], **match: Any) -> dict[str, Any]:
    return next(a for a in message["whiteboard_actions"]
                if all(a.get(k) == v for k, v in match.items()))  # fmt: skip


def ref(message: dict[str, Any], action: dict[str, Any], gesture: str, confidence: float) -> dict:
    return {"message_id": message["message_id"], "action_id": action["action_id"],
            "gesture": gesture, "confidence": confidence}  # fmt: skip


def pending(client: TestClient, sid: str) -> dict[str, Any]:
    with client.app.state.session_factory() as db:
        return db.get(TutorSessionStateRow, sid).state["pending"]


def test_every_kind_of_input_is_one_consistent_record(client: TestClient) -> None:
    sid, first = start(client)
    bullet = item(first, style="bullet", text="Nucleus: contains DNA (genetic material) and "
                  "controls the cell")  # fmt: skip
    send(client, sid, "what does the cytoplasm do?", client_at="2026-12-21T10:00:00Z")
    send(client, sid, "and what about glucose?", input_mode="voice")
    send(client, sid, "Explain this", board_ref=ref(first, bullet, "circle", 0.9))
    question = pending(client, sid)["question_id"]
    send(client, sid, "the mitochondria, respiration releases energy", question_id=question)
    got = actions(client, sid)
    assert [a["modality"] for a in got] == ["text", "voice", "board", "widget"]
    assert [a["intent"] for a in got] == ["ask_question", "ask_question", "ask_question", "answer"]
    assert set(got[0]) >= {
        "action_id",
        "session_id",
        "message_id",
        "modality",
        "intent",
        "text",
        "question_id",
        "interruption",
        "board",
        "client_at",
        "received_at",
    }
    assert got[0]["client_at"] == "2026-12-21T10:00:00Z" and got[1]["client_at"] is None
    assert all(a["received_at"] for a in got)
    assert got[2]["board"] == {
        **ref(first, bullet, "circle", 0.9),
        "interpreted": True,
        "text": bullet["text"],
    }
    assert got[3]["question_id"] == question
    messages = client.get(f"{API}/instructor/sessions/{sid}").json()["messages"]
    student_ids = [m["message_id"] for m in messages if m["role"] == "student"]
    assert [a["message_id"] for a in got] == student_ids


def test_a_confident_board_mark_is_answered_about_that_item_and_never_marked(
    client: TestClient,
) -> None:
    sid, first = start(client)
    bullet = item(first, style="bullet", text="Cell membrane: controls what enters and leaves "
                  "the cell")  # fmt: skip
    before = pending(client, sid)["question_id"]
    reply = send(client, sid, "Explain this", board_ref=ref(first, bullet, "circle", 0.82))
    assert reply["tutor"]["move"] == "answer_question"
    assert reply["tutor"]["assessment"]["verdict"] is None
    assert "You marked “Cell membrane: controls what enters and leaves the cell”" in reply["text"]
    assert "The outer line is the cell membrane" in reply["text"], "explained, not read back"
    assert pending(client, sid)["question_id"] == before


def test_a_drawing_is_named_with_all_its_labelled_layers(client: TestClient) -> None:
    sid, first = start(client)
    figure = item(first, type="draw_figure", title="An animal cell")
    send(client, sid, "Why?", board_ref=ref(first, figure, "underline", 0.75))
    board = actions(client, sid)[0]["board"]
    assert board["interpreted"] is True
    assert board["text"] == "An animal cell: Cell membrane, Cytoplasm, Nucleus, Mitochondrion"


@pytest.mark.parametrize(
    "case",
    ["unsure", "missing_item", "other_session"],
    ids=["below 0.6", "no such item", "foreign"],
)
def test_an_unclear_mark_is_never_guessed_or_marked_as_an_answer(
    client: TestClient, case: str
) -> None:
    sid, first = start(client)
    other_sid, other_first = start(client)
    bullet = item(first, style="bullet", text="Cytoplasm: jelly where most chemical reactions "
                  "happen")  # fmt: skip
    board_ref = {
        "unsure": ref(first, bullet, "circle", 0.45),
        "missing_item": {**ref(first, bullet, "tap", 1.0), "action_id": "wb_999"},
        "other_session": ref(
            other_first, item(other_first, style="bullet", text=bullet["text"]), "tap", 1.0
        ),  # fmt: skip
    }[case]
    before = pending(client, sid)
    reply = send(client, sid, "Explain this", board_ref=board_ref)
    assert reply["tutor"]["move"] == "clarify"
    assert "couldn't tell which part of the board you meant" in reply["text"]
    assert reply["tutor"]["assessment"]["verdict"] is None
    after = pending(client, sid)
    assert after["question_id"] == before["question_id"] and after["attempt"] == before["attempt"]
    board = actions(client, sid)[0]["board"]
    assert board["interpreted"] is False and board["confidence"] == board_ref["confidence"]
    assert other_sid != sid


def test_a_board_mark_can_cut_in_and_the_explanation_carries_on(client: TestClient) -> None:
    sid, first = start(client)
    bullet = item(first, style="bullet", text="Cell membrane: controls what enters and leaves "
                  "the cell")  # fmt: skip
    reply = send(
        client, sid, "Explain this",
        board_ref=ref(first, bullet, "highlight", 0.9),
        interruption={"message_id": first["message_id"], "beat": 4},
    )  # fmt: skip
    assert reply["tutor"]["move"] == "answer_question"
    assert reply["tutor"]["resumes"] == {"message_id": first["message_id"], "beat": 4}
    got = actions(client, sid)[0]
    assert got["modality"] == "board" and got["interruption"]["beat"] == 4


class _Recorder:
    def __init__(self) -> None:
        self.contents: list[str] = []

    def generate(self, *, system: str, messages: list[dict[str, Any]], **kw: Any) -> str:
        self.contents.append(messages[-1]["content"])
        return json.dumps({"text": "Okay.", "speech_text": "Okay.", "board": [], "beats": []})


def test_the_tutor_model_receives_the_same_action_object(tmp_path: Path) -> None:
    model = _Recorder()
    app = create_app(make_settings(tmp_path, llm_provider="groq", llm_api_key="test"))
    app.dependency_overrides[get_model_factory] = lambda: lambda _settings: model
    with TestClient(app) as c:
        sid, first = start(c)
        bullet = item(first, style="bullet", text="Nucleus: contains DNA (genetic material) and "
                      "controls the cell")  # fmt: skip
        mark = ref(first, bullet, "circle", 0.9)
        send(c, sid, "Explain this", input_mode="voice", board_ref=mark,
             client_at="2026-12-21T10:00:00Z")  # fmt: skip
    sent = model.contents[-1]
    payload = (
        json.loads(sent)
        if sent.startswith("{")
        else json.loads(sent.split("[student_action: ", 1)[1].rstrip("]"))
    )
    action = payload.get("student_action", payload)
    assert action["modality"] == "board" and action["intent"] == "ask_question"
    assert action["board"] == {
        "gesture": "circle",
        "interpreted": True,
        "confidence": 0.9,
        "item": bullet["text"],
    }
    assert action["client_at"] == "2026-12-21T10:00:00Z"


def test_actions_are_private_and_requests_are_checked(client: TestClient) -> None:
    sid, first = start(client)
    send(client, sid, "hello")
    r = client.get(f"{API}/instructor/sessions/{sid}/actions", params={"student_id": ALI})
    assert r.status_code == 404
    bad = client.post(
        f"{API}/instructor/sessions/{sid}/messages",
        json={"student_id": SARA, "text": "x",
              "board_ref": {**ref(first, first["whiteboard_actions"][1], "circle", 1.5)}},
    )  # fmt: skip
    assert bad.status_code == 422
    weird = client.post(
        f"{API}/instructor/sessions/{sid}/messages",
        json={"student_id": SARA, "text": "x",
              "board_ref": {**ref(first, first["whiteboard_actions"][1], "scribble", 0.9)}},
    )  # fmt: skip
    assert weird.status_code == 422

"""P02 instructor endpoints: real FastAPI routes + SQLite persistence, with a fake LLM."""

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.contracts.instructor import LessonSession, StudentMessageResponse
from app.core.config import Settings
from app.core.errors import AppError
from app.db.models import LessonMessageRow, LessonRow, TopicRow
from app.domains.instructor.llm import get_model_factory, provider_unavailable
from app.main import create_app
from tests.conftest import make_settings

STUDENT = "stu_demo_ali"
OTHER_STUDENT = "stu_demo_sara"
TOPIC = "topic_simultaneous_linear_equations"
LESSON = "lesson_sle_elimination_intro"


def reply(text: str, speech: str = "", board: list[dict[str, Any]] | None = None) -> str:
    return json.dumps({"text": text, "speech_text": speech, "board": board or []})


def board_item(kind: str, ref: str, **fields: str) -> dict[str, str]:
    item = {
        "kind": kind,
        "ref": ref,
        "latex": "",
        "label": "",
        "text": "",
        "target_ref": "",
        "color": "",
        "note": "",
    }
    item.update(fields)
    return item


class FakeModel:
    """Stands in for the provider. Queue outputs (strings or exceptions); records each call."""

    def __init__(self) -> None:
        self.outputs: list[str | Exception] = []
        self.calls: list[dict[str, Any]] = []

    def generate(self, *, system: str, messages: list[dict[str, Any]]) -> str:
        self.calls.append({"system": system, "messages": messages})
        out = self.outputs.pop(0) if self.outputs else reply("Default explanation.")
        if isinstance(out, Exception):
            raise out
        return out


@pytest.fixture
def llm_settings(tmp_path: Path) -> Settings:
    return make_settings(tmp_path, llm_provider="anthropic", llm_api_key="test-key")


@pytest.fixture
def fake() -> FakeModel:
    return FakeModel()


@pytest.fixture
def ai_client(llm_settings: Settings, fake: FakeModel) -> Iterator[TestClient]:
    app = create_app(llm_settings)
    app.dependency_overrides[get_model_factory] = lambda: lambda _settings: fake
    with TestClient(app) as test_client:
        yield test_client


def start(client: TestClient, **context: Any) -> dict[str, Any]:
    body = {
        "student_id": STUDENT,
        "mode": "chat",
        "context": {"topic_id": TOPIC, "lesson_id": LESSON, **context},
    }
    response = client.post("/api/v1/instructor/sessions", json=body)
    assert response.status_code == 201, response.text
    return response.json()


def send(client: TestClient, session_id: str, text: str, student: str = STUDENT):
    return client.post(
        f"/api/v1/instructor/sessions/{session_id}/messages",
        json={"student_id": student, "text": text},
    )


def assert_error(response, status: int, code: str) -> dict[str, Any]:
    assert response.status_code == status, response.text
    body = response.json()
    assert set(body) == {"error"}
    assert set(body["error"]) == {"code", "message", "details"}
    assert body["error"]["code"] == code
    assert isinstance(body["error"]["message"], str) and body["error"]["message"]
    return body["error"]


def stored_messages(client: TestClient) -> list[LessonMessageRow]:
    with client.app.state.session_factory() as db:
        return list(db.query(LessonMessageRow).all())


# --- Starting and reading sessions -------------------------------------------------------


def test_start_session_returns_contract_and_preserves_context(client: TestClient) -> None:
    data = start(client)
    session = LessonSession.model_validate(data)
    assert session.session_id.startswith("ses_")
    assert session.student_id == STUDENT
    assert session.context.topic_id == TOPIC and session.context.lesson_id == LESSON
    assert session.status == "active" and session.messages == []
    assert data["created_at"].endswith("Z") or "+00:00" in data["created_at"]


def test_start_session_without_ai_credentials_still_works(client: TestClient) -> None:
    # Starting a session needs no AI provider; only sending a message does.
    assert start(client)["status"] == "active"


def test_unknown_student_is_404(client: TestClient) -> None:
    response = client.post(
        "/api/v1/instructor/sessions",
        json={"student_id": "stu_nobody", "context": {"topic_id": TOPIC}},
    )
    assert assert_error(response, 404, "not_found")["details"] == {"id": "stu_nobody"}


def test_unknown_topic_is_404(client: TestClient) -> None:
    response = client.post(
        "/api/v1/instructor/sessions",
        json={"student_id": STUDENT, "context": {"topic_id": "topic_nope"}},
    )
    assert_error(response, 404, "not_found")


def test_malformed_ids_fail_validation(client: TestClient) -> None:
    response = client.post(
        "/api/v1/instructor/sessions",
        json={"student_id": "tch_demo_khan", "context": {"topic_id": TOPIC}},
    )
    assert_error(response, 422, "validation_error")


def test_unknown_lesson_is_404(client: TestClient) -> None:
    response = client.post(
        "/api/v1/instructor/sessions",
        json={"student_id": STUDENT, "context": {"topic_id": TOPIC, "lesson_id": "lesson_nope"}},
    )
    assert_error(response, 404, "not_found")


def test_lesson_from_another_topic_is_rejected(client: TestClient) -> None:
    with client.app.state.session_factory() as db:
        db.add(
            TopicRow(
                id="topic_other",
                subject_id="subj_cambridge_igcse_mathematics",
                name="Other",
                description="Another topic",
            )
        )
        db.flush()
        db.add(
            LessonRow(
                id="lesson_other",
                topic_id="topic_other",
                title="Other lesson",
                summary="...",
                objective_ids=[],
                concept_ids=[],
                worked_examples=[],
            )
        )
        db.commit()
    response = client.post(
        "/api/v1/instructor/sessions",
        json={"student_id": STUDENT, "context": {"topic_id": TOPIC, "lesson_id": "lesson_other"}},
    )
    error = assert_error(response, 422, "validation_error")
    assert error["details"]["errors"][0]["loc"] == ["body", "context", "lesson_id"]


def test_question_and_misconception_must_exist(client: TestClient) -> None:
    for context in ({"question_id": "q_nope"}, {"focus_misconception_id": "misc_nope"}):
        response = client.post(
            "/api/v1/instructor/sessions",
            json={"student_id": STUDENT, "mode": "chat", "context": {"topic_id": TOPIC, **context}},
        )
        assert_error(response, 404, "not_found")


def test_get_session_and_missing_session(client: TestClient) -> None:
    created = start(client)
    fetched = client.get(f"/api/v1/instructor/sessions/{created['session_id']}")
    assert fetched.status_code == 200
    assert fetched.json() == created
    missing = client.get("/api/v1/instructor/sessions/ses_0000000000000000")
    assert_error(missing, 404, "not_found")


# --- Conversation ------------------------------------------------------------------------


def test_send_message_returns_validated_reply(ai_client: TestClient, fake: FakeModel) -> None:
    session_id = start(ai_client)["session_id"]
    fake.outputs.append(
        reply(
            "Add the equations so $+y$ and $-y$ cancel: $2x = 14$.",
            "Add the equations so plus y and minus y cancel. Two x equals fourteen.",
            [
                board_item("math", "a1", latex="(x+y)+(x-y)=10+4", label="Add"),
                board_item("math", "a2", latex="2x = 14"),
                board_item("highlight", "a3", target_ref="a1", color="green", note="y cancels"),
            ],
        )
    )
    response = send(ai_client, session_id, "Teach me how to solve simultaneous equations.")
    assert response.status_code == 200, response.text
    result = StudentMessageResponse.model_validate(response.json())

    assert result.student_message.role == "student"
    assert result.student_message.text == "Teach me how to solve simultaneous equations."
    assert result.student_message.input_mode == "text"
    assert result.instructor_message.role == "instructor"
    assert result.instructor_message.session_id == session_id
    actions = response.json()["instructor_message"]["whiteboard_actions"]
    assert [a["action_id"] for a in actions] == ["wb_001", "wb_002", "wb_003"]
    assert actions[2] == {
        "type": "highlight",
        "action_id": "wb_003",
        "target_action_id": "wb_001",
        "color": "green",
        "note": "y cancels",
    }

    call = fake.calls[0]
    assert "Simultaneous linear equations" in call["system"]
    assert "Solving simultaneous equations by elimination" in call["system"]  # lesson title
    assert "x + y = 10" in call["system"] or "x+y=10" in call["system"]  # worked example
    assert "Cambridge IGCSE" in call["system"]
    assert call["messages"] == [
        {"role": "user", "content": "Teach me how to solve simultaneous equations."}
    ]


def test_history_is_chronological_and_context_is_sent(
    ai_client: TestClient, fake: FakeModel
) -> None:
    session_id = start(ai_client)["session_id"]
    fake.outputs += [
        reply(
            "First, multiply equation 2 by 2.",
            board=[board_item("math", "s1", latex="2x - 2y = 8", label="Step 1")],
        ),
        reply("We multiplied so the y coefficients match."),
        reply("Think of it like balancing scales."),
    ]
    send(ai_client, session_id, "Teach me elimination.")
    send(ai_client, session_id, "Why did you multiply the second equation by 2?")
    send(ai_client, session_id, "I still don't understand.")

    session = ai_client.get(f"/api/v1/instructor/sessions/{session_id}").json()
    roles = [m["role"] for m in session["messages"]]
    assert roles == ["student", "instructor"] * 3
    times = [m["created_at"] for m in session["messages"]]
    assert times == sorted(times)
    assert session["messages"][4]["text"] == "I still don't understand."

    third_call = fake.calls[2]["messages"]
    assert [m["role"] for m in third_call] == ["user", "assistant", "user", "assistant", "user"]
    assert "Why did you multiply" in third_call[2]["content"]
    assert "[Whiteboard: Step 1: 2x - 2y = 8]" in third_call[1]["content"]
    assert third_call[-1]["content"] == "I still don't understand."


def test_history_window_is_bounded(ai_client: TestClient, fake: FakeModel) -> None:
    from app.domains.instructor.service import MAX_HISTORY_MESSAGES

    session_id = start(ai_client)["session_id"]
    for i in range(MAX_HISTORY_MESSAGES // 2 + 3):
        assert send(ai_client, session_id, f"Question {i}").status_code == 200
    last_call = fake.calls[-1]["messages"]
    assert len(last_call) <= MAX_HISTORY_MESSAGES + 1
    assert last_call[0]["role"] == "user"


def test_voice_and_text_messages_share_one_history(ai_client: TestClient, fake: FakeModel) -> None:
    """P03: transcribed speech uses the same endpoint with input_mode 'voice'."""
    session_id = start(ai_client)["session_id"]
    fake.outputs += [reply("Typed answer."), reply("Spoken answer.")]
    typed = send(ai_client, session_id, "Typed question")
    spoken = ai_client.post(
        f"/api/v1/instructor/sessions/{session_id}/messages",
        json={"student_id": STUDENT, "text": "Spoken question", "input_mode": "voice"},
    )
    assert typed.status_code == 200 and spoken.status_code == 200
    assert spoken.json()["student_message"]["input_mode"] == "voice"
    assert spoken.json()["instructor_message"]["speech_text"] == "Spoken answer."

    history = ai_client.get(f"/api/v1/instructor/sessions/{session_id}").json()["messages"]
    assert [(m["role"], m["input_mode"]) for m in history] == [
        ("student", "text"),
        ("instructor", None),
        ("student", "voice"),
        ("instructor", None),
    ]
    # The model sees the spoken question as ordinary text in the same conversation.
    assert fake.calls[1]["messages"][-1] == {"role": "user", "content": "Spoken question"}


def test_other_student_cannot_post_to_session(ai_client: TestClient, fake: FakeModel) -> None:
    session_id = start(ai_client)["session_id"]
    response = send(ai_client, session_id, "Hello", student=OTHER_STUDENT)
    assert_error(response, 404, "not_found")
    assert fake.calls == [] and stored_messages(ai_client) == []


def test_blank_message_is_rejected(ai_client: TestClient, fake: FakeModel) -> None:
    session_id = start(ai_client)["session_id"]
    assert_error(send(ai_client, session_id, "   "), 422, "validation_error")
    assert_error(send(ai_client, session_id, ""), 422, "validation_error")
    assert fake.calls == []


def test_message_to_missing_session_is_404(ai_client: TestClient) -> None:
    assert_error(send(ai_client, "ses_0000000000000000", "Hi"), 404, "not_found")


def test_conversation_persists_across_app_restarts(llm_settings: Settings) -> None:
    fake = FakeModel()
    fake.outputs.append(reply("Persisted answer."))
    app = create_app(llm_settings)
    app.dependency_overrides[get_model_factory] = lambda: lambda _s: fake
    with TestClient(app) as first:
        session_id = start(first)["session_id"]
        assert send(first, session_id, "Remember me").status_code == 200

    with TestClient(create_app(llm_settings)) as second:  # new app, engine and DB sessions
        session = second.get(f"/api/v1/instructor/sessions/{session_id}").json()
    assert [m["text"] for m in session["messages"]] == ["Remember me", "Persisted answer."]
    assert session["context"]["lesson_id"] == LESSON


# --- Configuration and provider failures -------------------------------------------------


def test_missing_ai_configuration_returns_503(client: TestClient) -> None:
    session_id = start(client)["session_id"]
    error = assert_error(send(client, session_id, "Hi"), 503, "ai_not_configured")
    assert error["details"]["variables"] == ["LLM_PROVIDER", "LLM_API_KEY"]
    assert stored_messages(client) == []


def test_unsupported_provider_returns_503(tmp_path: Path) -> None:
    settings = make_settings(tmp_path, llm_provider="someprovider", llm_api_key="k")
    with TestClient(create_app(settings)) as client:
        session_id = start(client)["session_id"]
        error = assert_error(send(client, session_id, "Hi"), 503, "ai_not_configured")
    assert error["details"]["reason"] == "unsupported_provider"


def test_provider_failure_keeps_session_intact(ai_client: TestClient, fake: FakeModel) -> None:
    session_id = start(ai_client)["session_id"]
    fake.outputs += [provider_unavailable("Provider down.", "timeout"), reply("Back online.")]

    error = assert_error(send(ai_client, session_id, "First try"), 503, "service_unavailable")
    assert error["details"]["reason"] == "timeout"
    assert stored_messages(ai_client) == []

    retry = send(ai_client, session_id, "First try")
    assert retry.status_code == 200
    texts = [
        m["text"]
        for m in ai_client.get(f"/api/v1/instructor/sessions/{session_id}").json()["messages"]
    ]
    assert texts == ["First try", "Back online."]


@pytest.mark.parametrize("raw", ["", "   ", "{}", '{"text": ""}', "[1, 2]", "{not json"])
def test_unusable_model_output_returns_503_and_stores_nothing(
    ai_client: TestClient, fake: FakeModel, raw: str
) -> None:
    session_id = start(ai_client)["session_id"]
    fake.outputs.append(raw)
    error = assert_error(send(ai_client, session_id, "Hi"), 503, "service_unavailable")
    assert error["details"]["reason"] == "unusable_reply"
    assert stored_messages(ai_client) == []


def test_plain_text_output_falls_back_without_board(ai_client: TestClient, fake: FakeModel) -> None:
    session_id = start(ai_client)["session_id"]
    fake.outputs.append("Subtract the equations to remove $x$.")
    message = send(ai_client, session_id, "Hi").json()["instructor_message"]
    assert message["text"] == "Subtract the equations to remove $x$."
    assert message["whiteboard_actions"] == []
    assert "$" not in message["speech_text"] and "remove x" in message["speech_text"]


def test_truncated_json_output_recovers_text(ai_client: TestClient, fake: FakeModel) -> None:
    session_id = start(ai_client)["session_id"]
    fake.outputs.append('{"text": "Add the two equations so that $y$ cancels", "speech_text": "Ad')
    message = send(ai_client, session_id, "Hi").json()["instructor_message"]
    assert message["text"] == "Add the two equations so that $y$ cancels"
    assert message["whiteboard_actions"] == []


def test_app_errors_from_model_pass_through(ai_client: TestClient, fake: FakeModel) -> None:
    session_id = start(ai_client)["session_id"]
    fake.outputs.append(AppError(503, "ai_not_configured", "Bad key.", {"reason": "invalid"}))
    assert_error(send(ai_client, session_id, "Hi"), 503, "ai_not_configured")

"""Integration: the student instructor (P02) on Groq, the provider the teacher module uses.

Real: the instructor HTTP routes, SQLite persistence, prompt/history building, reply validation
and the `GroqTeachingModel` adapter (request shape, history budget, error mapping, pacing). Fake:
only the Groq HTTP client, so CI never calls Groq.
"""

import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.errors import AppError
from app.domains.instructor.llm import (
    GROQ_MAX_OUTPUT_TOKENS,
    GROQ_PACING_OUTPUT_TOKENS,
    AnthropicTeachingModel,
    GroqTeachingModel,
    create_teaching_model,
    get_model_factory,
)
from app.domains.instructor.replies import REPLY_SCHEMA
from app.main import create_app
from tests.conftest import make_settings
from tests.test_instructor import LESSON, STUDENT, TOPIC, board_item, reply


class FakeGroq:
    """Records `chat.completions.create` calls; returns queued contents or raises errors."""

    def __init__(self, *outputs: Any) -> None:
        self.outputs = list(outputs)
        self.calls: list[dict[str, Any]] = []
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self.create))

    def create(self, **kwargs: Any):
        self.calls.append(kwargs)
        out = self.outputs.pop(0)
        if isinstance(out, Exception):
            raise out
        content, finish = out if isinstance(out, tuple) else (out, "stop")
        message = SimpleNamespace(content=content)
        return SimpleNamespace(choices=[SimpleNamespace(finish_reason=finish, message=message)])


def groq_model(fake: FakeGroq, model: str, **kw: Any) -> GroqTeachingModel:
    kw.setdefault("tokens_per_minute", 7_000)
    kw.setdefault("requests_per_minute", 1_000)
    return GroqTeachingModel("test-key", model, client=fake, **kw)


_REQ = httpx.Request("POST", "https://api.groq.com/openai/v1/chat/completions")


def _status(name: str, code: int) -> Exception:
    import groq

    return getattr(groq, name)("error", response=httpx.Response(code, request=_REQ), body=None)


def _rejected(generation: str) -> Exception:
    """Groq's 400 when the generated JSON fails its check; it returns what it generated."""
    import groq

    body = {"error": {"code": "json_validate_failed", "failed_generation": generation}}
    return groq.BadRequestError("error", response=httpx.Response(400, request=_REQ), body=body)


# --- Through the real instructor API --------------------------------------------------------


def test_lesson_conversation_runs_on_groq_with_board_and_memory(tmp_path: Path) -> None:
    settings = make_settings(tmp_path, llm_provider="groq", llm_api_key="test-key")
    first = reply(
        "To eliminate y, add the two equations because the y terms are opposites.",
        "Add the equations so the y terms cancel.",
        [board_item("math", "eq1", latex="x + y = 10", label="Equation 1"),
         board_item("math", "eq2", latex="x - y = 2", label="Equation 2"),
         board_item("highlight", "h1", target_ref="eq1", color="yellow", note="+y")],
    )  # fmt: skip
    second = reply("Then substitute x = 6 into equation 1 to get y = 4.", "Substitute back.")
    fake = FakeGroq(first, second)
    model = groq_model(fake, "openai/gpt-oss-20b-api-test")
    app = create_app(settings)
    app.dependency_overrides[get_model_factory] = lambda: lambda _settings: model
    with TestClient(app) as client:
        session = client.post(
            "/api/v1/instructor/sessions",
            json={
                "student_id": STUDENT,
                "mode": "chat",
                "context": {"topic_id": TOPIC, "lesson_id": LESSON},
            },
        ).json()
        url = f"/api/v1/instructor/sessions/{session['session_id']}/messages"
        r1 = client.post(url, json={"student_id": STUDENT, "text": "How do I eliminate y?"})
        assert r1.status_code == 200, r1.text
        r2 = client.post(url, json={"student_id": STUDENT, "text": "What do I do next?"})
        assert r2.status_code == 200, r2.text

    msg = r1.json()["instructor_message"]
    assert "add the two equations" in msg["text"]
    kinds = [a["type"] for a in msg["whiteboard_actions"]]
    assert kinds.count("write_math") == 2 and "highlight" in kinds  # structured board kept

    call1, call2 = fake.calls
    assert call1["messages"][0]["role"] == "system"
    assert "elimination" in call1["messages"][0]["content"].lower()  # lesson context in prompt
    assert call1["response_format"]["json_schema"] == {
        "name": "instructor_reply",
        "strict": False,  # replies.py validates server-side (see the json_validate tests)
        "schema": REPLY_SCHEMA,
    }
    assert call1["max_completion_tokens"] == GROQ_MAX_OUTPUT_TOKENS
    # Session memory: the second request carries the first exchange, incl. its board working.
    roles = [m["role"] for m in call2["messages"]]
    assert roles == ["system", "user", "assistant", "user"]
    assert "How do I eliminate y?" in call2["messages"][1]["content"]
    # Earlier instructor turns are sent in the reply format (keeps follow-ups in JSON).
    earlier = json.loads(call2["messages"][2]["content"])
    assert set(earlier) == {"text", "speech_text", "board"}
    assert "add the two equations" in earlier["text"] and "[Whiteboard:" in earlier["text"]


# --- Adapter units --------------------------------------------------------------------------


def test_history_is_trimmed_oldest_first_to_fit_the_free_tier_budget() -> None:
    fake = FakeGroq(reply("ok"))
    model = groq_model(fake, "trim-test", tokens_per_minute=GROQ_PACING_OUTPUT_TOKENS + 1_500)
    long_turn = "x" * 3_000  # ~1000 estimated tokens each
    messages = [
        {"role": "user", "content": "old question " + long_turn},
        {"role": "assistant", "content": "old answer " + long_turn},
        {"role": "user", "content": "latest question"},
    ]
    model.generate(system="S", messages=messages)
    sent = fake.calls[0]["messages"]
    assert [m["content"] for m in sent[1:]] == ["latest question"]  # newest kept, oldest dropped


def test_short_history_is_sent_unchanged() -> None:
    fake = FakeGroq(reply("ok"))
    messages = [
        {"role": "user", "content": "a"},
        {"role": "assistant", "content": "b"},
        {"role": "user", "content": "c"},
    ]
    groq_model(fake, "keep-test").generate(system="S", messages=messages)
    sent = fake.calls[0]["messages"][1:]
    assert [m["role"] for m in sent] == ["user", "assistant", "user"]
    assert [sent[0]["content"], sent[2]["content"]] == ["a", "c"]
    assert json.loads(sent[1]["content"])["text"] == "b"


def test_cut_off_reply_is_returned_for_text_recovery() -> None:
    fake = FakeGroq(('{"text": "Partial expla', "length"))
    assert groq_model(fake, "length-test").generate(system="S", messages=[]) == (
        '{"text": "Partial expla'
    )


@pytest.mark.parametrize(
    ("error", "code", "reason"),
    [
        (_status("AuthenticationError", 401), "ai_not_configured", "invalid_api_key"),
        (_status("NotFoundError", 404), "ai_not_configured", "model_unavailable"),
        (_status("RateLimitError", 429), "service_unavailable", "rate_limited"),
        (_status("BadRequestError", 400), "service_unavailable", "bad_response"),
        (_status("InternalServerError", 500), "service_unavailable", "provider_error"),
    ],
)
def test_groq_errors_map_to_instructor_errors(error: Exception, code: str, reason: str) -> None:
    model = groq_model(FakeGroq(error), f"err-test-{reason}")
    with pytest.raises(AppError) as info:
        model.generate(system="S", messages=[{"role": "user", "content": "hi"}])
    assert info.value.status_code == 503
    assert info.value.code == code and info.value.details["reason"] == reason
    assert "test-key" not in info.value.message  # never leak the key


def test_timeout_and_connection_errors() -> None:
    import groq

    for error, reason in (
        (groq.APITimeoutError(request=_REQ), "timeout"),
        (groq.APIConnectionError(request=_REQ), "connection"),
    ):
        model = groq_model(FakeGroq(error), f"net-test-{reason}")
        with pytest.raises(AppError) as info:
            model.generate(system="S", messages=[])
        assert info.value.details["reason"] == reason


def test_free_tier_pacing_fails_fast_with_a_retry_hint() -> None:
    model = groq_model(FakeGroq(reply("one"), reply("two")), "pace-test", requests_per_minute=1)
    model.generate(system="S", messages=[])
    with pytest.raises(AppError) as info:
        model.generate(system="S", messages=[])
    assert info.value.details["reason"] == "rate_limited"
    assert 1 <= info.value.details["retry_after_seconds"] <= 60


def test_student_and_teacher_share_one_free_tier_pacer(tmp_path: Path) -> None:
    from app.domains.teacher.providers import ProcessingProviders

    settings = make_settings(tmp_path, llm_provider="groq", llm_api_key="k")
    student = create_teaching_model(settings)
    teacher = ProcessingProviders(settings).llm()
    assert isinstance(student, GroqTeachingModel)
    assert student.model == teacher.model == "openai/gpt-oss-20b"
    assert student._pacer is teacher.pacer


def test_factory_selects_groq_by_default_model_and_keeps_anthropic(tmp_path: Path) -> None:
    custom = create_teaching_model(
        make_settings(tmp_path, llm_provider="groq", llm_api_key="k", llm_model="other-model")
    )
    assert isinstance(custom, GroqTeachingModel) and custom.model == "other-model"
    claude = create_teaching_model(
        make_settings(tmp_path, llm_provider="anthropic", llm_api_key="k")
    )
    assert isinstance(claude, AnthropicTeachingModel)


def test_reply_schema_is_groq_strict_mode_compatible() -> None:
    """Strict mode needs every property required and no extra properties, at every level."""

    def check(node: dict) -> None:
        if node.get("type") == "object":
            assert node["additionalProperties"] is False
            assert set(node["required"]) == set(node["properties"])
            for child in node["properties"].values():
                check(child)
        if node.get("type") == "array":
            check(node["items"])

    check(json.loads(json.dumps(REPLY_SCHEMA)))


# --- Groq `json_validate_failed` (seen live on gpt-oss-20b) ----------------------------------


def test_rejected_but_valid_json_goes_to_server_side_validation() -> None:
    generation = json.dumps({"text": "Add the equations.", "speech_text": "Add them.",
                             "board": [{"kind": "math", "ref": "a", "latex": "3x = 9",
                                        "highlight": "unexpected extra key"}]})  # fmt: skip
    fake = FakeGroq(_rejected(generation))
    assert groq_model(fake, "reject-valid").generate(system="S", messages=[]) == generation
    assert len(fake.calls) == 1  # no second paid/limited call needed


def test_malformed_json_is_retried_once() -> None:
    fake = FakeGroq(_rejected('{"text": "broken \c'), reply("Fixed on retry."))
    out = groq_model(fake, "reject-retry").generate(system="S", messages=[])
    assert json.loads(out)["text"] == "Fixed on retry." and len(fake.calls) == 2


def test_malformed_twice_falls_back_to_text_recovery() -> None:
    from app.domains.instructor.replies import parse_reply

    broken = '{"text": "Add the two equations so y cancels.", "board": [{"kind": "ma'
    fake = FakeGroq(_rejected(broken), _rejected(broken))
    out = groq_model(fake, "reject-twice").generate(system="S", messages=[])
    recovered = parse_reply(out)
    assert recovered.text == "Add the two equations so y cancels."
    assert recovered.whiteboard_actions == [] and recovered.used_fallback  # nothing invented


def test_rejection_without_output_is_a_bad_response() -> None:
    model = groq_model(FakeGroq(_rejected(""), _rejected("")), "reject-empty")
    with pytest.raises(AppError) as info:
        model.generate(system="S", messages=[])
    assert info.value.details["reason"] == "bad_response"


def test_no_retry_when_the_budget_is_used_up_text_is_recovered_instead() -> None:
    from app.domains.instructor.replies import parse_reply

    broken = '{"text": "Subtract to cancel x.", "board": [{"kind": "ma'
    fake = FakeGroq(_rejected(broken), reply("unused"))
    model = groq_model(fake, "reject-budget", requests_per_minute=1)
    out = model.generate(system="S", messages=[])
    assert len(fake.calls) == 1  # did not wait for the next minute
    assert parse_reply(out).text == "Subtract to cancel x."

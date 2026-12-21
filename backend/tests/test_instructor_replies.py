"""Unit tests: reply parsing, whiteboard validation, speech text and the Anthropic adapter."""

import json
from types import SimpleNamespace
from typing import Any

import anthropic
import httpx2
import pytest
from pydantic import TypeAdapter

from app.contracts.instructor import WhiteboardAction
from app.core.errors import AppError
from app.domains.instructor.llm import AnthropicTeachingModel, create_teaching_model
from app.domains.instructor.replies import (
    REPLY_SCHEMA,
    UnusableReplyError,
    build_actions,
    latex_to_words,
    parse_reply,
    to_speech,
)
from tests.conftest import make_settings

ACTION = TypeAdapter(WhiteboardAction)


def item(kind: str, ref: str, **fields: str) -> dict[str, str]:
    base = {
        "kind": kind,
        "ref": ref,
        "latex": "",
        "label": "",
        "text": "",
        "target_ref": "",
        "color": "",
        "note": "",
    }
    base.update(fields)
    return base


# --- Whiteboard actions ------------------------------------------------------------------


def test_actions_get_sequential_ids_and_validate() -> None:
    actions = build_actions(
        [
            item("text", "t", text="Add the equations"),
            item("math", "m", latex="$2x = 14$", label="Step 1"),
            item("highlight", "h", target_ref="m", color="red"),
            item("clear", "c"),
        ]
    )
    assert [a["action_id"] for a in actions] == ["wb_001", "wb_002", "wb_003", "wb_004"]
    assert actions[1]["latex"] == "2x = 14"  # dollar delimiters stripped
    for action in actions:
        ACTION.validate_python(action)


def test_invalid_actions_are_dropped() -> None:
    actions = build_actions(
        [
            item("math", "ok", latex="x = 7"),
            item("math", "bad1", latex="\\frac{1}{2"),  # unbalanced
            item("math", "bad2", latex=""),  # empty
            item("math", "bad3", latex="x = $5$ + 1"),  # stray dollars
            item("highlight", "h1", target_ref="missing"),  # unknown target
            item("highlight", "h2", target_ref="bad1"),  # dropped target
            item("text", "t", text=""),
            item("unknown", "u"),
            "not an object",
        ]
    )
    assert actions == [
        {"type": "write_math", "action_id": "wb_001", "latex": "x = 7", "label": None}
    ]


def test_highlight_after_clear_is_dropped() -> None:
    actions = build_actions(
        [item("math", "a", latex="x=1"), item("clear", "c"), item("highlight", "h", target_ref="a")]
    )
    assert [a["type"] for a in actions] == ["write_math", "clear"]


def test_highlight_defaults_invalid_color() -> None:
    actions = build_actions(
        [item("math", "a", latex="x=1"), item("highlight", "h", target_ref="a", color="purple")]
    )
    assert actions[1]["color"] == "yellow"


def test_board_is_capped() -> None:
    actions = build_actions([item("math", f"a{i}", latex=f"x={i}") for i in range(40)])
    assert len(actions) == 12


# --- Parsing and fallbacks ---------------------------------------------------------------


def test_parse_valid_reply() -> None:
    raw = json.dumps(
        {
            "text": "Use $x = 7$.",
            "speech_text": "Use x equals seven.",
            "board": [item("math", "a", latex="x = 7")],
        }
    )
    result = parse_reply(raw)
    assert result.text == "Use $x = 7$." and result.speech_text == "Use x equals seven."
    assert not result.used_fallback and len(result.whiteboard_actions) == 1


def test_speech_with_latex_is_rebuilt_from_text() -> None:
    raw = json.dumps({"text": "So $2x = 14$.", "speech_text": "So $2x = 14$.", "board": []})
    speech = parse_reply(raw).speech_text
    assert "$" not in speech and "\\" not in speech
    assert "equals" in speech


@pytest.mark.parametrize("raw", ["", "{}", '{"text": "   "}', "[]", "{bad"])
def test_unusable_replies_raise(raw: str) -> None:
    with pytest.raises(UnusableReplyError):
        parse_reply(raw)


def test_plain_text_fallback_has_no_board() -> None:
    result = parse_reply("Just prose with $x$.")
    assert result.used_fallback and result.whiteboard_actions == []


def test_latex_to_words() -> None:
    assert latex_to_words("3x + 2y = 12") == "3x plus 2y equals 12"
    assert latex_to_words("x - y = 4") == "x minus y equals 4"
    assert latex_to_words("\\frac{14}{2} = 7") == "14 over 2 equals 7"
    assert latex_to_words("x^2") == "x squared"
    assert latex_to_words("2 \\times 3") == "2 times 3"


def test_to_speech_strips_markdown_and_math() -> None:
    assert to_speech("**Add** them: $x + y = 10$") == "Add them: x plus y equals 10"


def test_reply_schema_is_closed() -> None:
    assert REPLY_SCHEMA["additionalProperties"] is False
    item_schema = REPLY_SCHEMA["properties"]["board"]["items"]
    assert item_schema["additionalProperties"] is False
    assert set(item_schema["required"]) == set(item_schema["properties"])


# --- Anthropic adapter (SDK mocked; no network) ------------------------------------------


class FakeMessages:
    def __init__(self, result: Any) -> None:
        self.result = result
        self.kwargs: dict[str, Any] = {}

    def create(self, **kwargs: Any) -> Any:
        self.kwargs = kwargs
        if isinstance(self.result, Exception):
            raise self.result
        return self.result


def make_model(
    result: Any, model: str = "claude-opus-5-5"
) -> tuple[AnthropicTeachingModel, FakeMessages]:
    llm = AnthropicTeachingModel("test-key", model)
    messages = FakeMessages(result)
    llm._client = SimpleNamespace(beta=SimpleNamespace(messages=messages))
    return llm, messages


def response(*blocks: Any, stop_reason: str = "end_turn") -> SimpleNamespace:
    return SimpleNamespace(content=list(blocks), stop_reason=stop_reason)


def text_block(text: str) -> SimpleNamespace:
    return SimpleNamespace(type="text", text=text)


def test_adapter_sends_schema_limits_and_fallbacks() -> None:
    llm, fake = make_model(response(text_block('{"text":"hi"}')))
    out = llm.generate(system="SYS", messages=[{"role": "user", "content": "Hi"}])
    assert out == '{"text":"hi"}'
    kw = fake.kwargs
    assert kw["model"] == "claude-opus-5-5"
    assert kw["system"] == "SYS"
    assert kw["max_tokens"] <= 8000
    assert kw["output_config"]["format"] == {"type": "json_schema", "schema": REPLY_SCHEMA}
    assert kw["fallbacks"] == "default"
    assert kw["betas"] == ["server-side-fallback-2026-07-01"]
    assert "temperature" not in kw


def test_adapter_omits_fallbacks_for_other_models() -> None:
    llm, fake = make_model(response(text_block("{}")), model="claude-haiku-5-5")
    llm.generate(system="S", messages=[])
    assert "fallbacks" not in fake.kwargs and "betas" not in fake.kwargs


def test_adapter_keeps_text_after_fallback_switch() -> None:
    llm, _ = make_model(
        response(
            text_block('{"text": "partial'),
            SimpleNamespace(type="fallback"),
            text_block('{"text":"final"}'),
        )
    )
    assert llm.generate(system="S", messages=[]) == '{"text":"final"}'


def test_adapter_refusal_is_service_unavailable() -> None:
    llm, _ = make_model(response(stop_reason="refusal"))
    with pytest.raises(AppError) as info:
        llm.generate(system="S", messages=[])
    assert info.value.code == "service_unavailable" and info.value.details["reason"] == "refusal"


_REQ = httpx2.Request("POST", "https://api.anthropic.com/v1/messages")


def _status(cls: type, code: int) -> Exception:
    return cls("error", response=httpx2.Response(code, request=_REQ), body=None)


@pytest.mark.parametrize(
    ("error", "code", "reason"),
    [
        (_status(anthropic.AuthenticationError, 401), "ai_not_configured", "invalid_api_key"),
        (_status(anthropic.NotFoundError, 404), "ai_not_configured", "model_unavailable"),
        (_status(anthropic.RateLimitError, 429), "service_unavailable", "rate_limited"),
        (_status(anthropic.InternalServerError, 500), "service_unavailable", "provider_error"),
        (anthropic.APITimeoutError(request=_REQ), "service_unavailable", "timeout"),
        (anthropic.APIConnectionError(request=_REQ), "service_unavailable", "connection"),
    ],
)
def test_adapter_maps_provider_errors(error: Exception, code: str, reason: str) -> None:
    llm, _ = make_model(error)
    with pytest.raises(AppError) as info:
        llm.generate(system="S", messages=[])
    assert info.value.status_code == 503
    assert info.value.code == code and info.value.details["reason"] == reason


def test_factory_uses_default_model_and_requires_key(tmp_path) -> None:
    with pytest.raises(AppError) as info:
        create_teaching_model(make_settings(tmp_path))
    assert info.value.code == "ai_not_configured"
    model = create_teaching_model(
        make_settings(tmp_path, llm_provider="anthropic", llm_api_key="k")
    )
    assert isinstance(model, AnthropicTeachingModel) and model.model == "claude-opus-5-5"
    custom = create_teaching_model(
        make_settings(
            tmp_path, llm_provider="anthropic", llm_api_key="k", llm_model="claude-haiku-5-5"
        )
    )
    assert custom.model == "claude-haiku-5-5"

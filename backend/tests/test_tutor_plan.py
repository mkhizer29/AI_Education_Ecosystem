"""FYP-22: the lesson planner and teaching state machine, seen as a plan.

Given an objective, the tutor plans a multi-step lesson, teaches it without being prompted step
by step, checks progress after every answer, and resumes at the saved step after a restart. A
planned lesson that can't be used falls back to the curriculum and says why. Long lessons keep
their context for the model through a "lesson so far" digest.
"""

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.contracts.curriculum import TopicDetail
from app.db.models import TutorSessionStateRow
from app.domains.instructor.llm import get_model_factory
from app.domains.tutor import lesson_planner
from app.main import create_app
from tests.conftest import make_settings

API = "/api/v1"
SARA = "stu_demo_sara"
CELL = "topic_cell_structure"


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    with TestClient(create_app(make_settings(tmp_path))) as c:
        yield c


def start(client: TestClient, **context: Any) -> dict[str, Any]:
    r = client.post(
        f"{API}/instructor/sessions",
        json={"student_id": SARA, "context": {"topic_id": CELL, **context}},
    )
    assert r.status_code == 201, r.text
    return r.json()


def say(client: TestClient, sid: str, text: str) -> dict[str, Any]:
    r = client.post(
        f"{API}/instructor/sessions/{sid}/messages", json={"student_id": SARA, "text": text}
    )
    assert r.status_code == 200, r.text
    return r.json()["instructor_message"]


def plan(client: TestClient, sid: str) -> dict[str, Any]:
    r = client.get(f"{API}/instructor/sessions/{sid}/tutor")
    assert r.status_code == 200, r.text
    return r.json()["plan"]


def answer_key(client: TestClient, sid: str) -> str:
    with client.app.state.session_factory() as db:
        return db.get(TutorSessionStateRow, sid).state["pending"]["key"]["check"]["answer"]


def statuses(p: dict[str, Any]) -> list[tuple[str, str]]:
    return [(s["kind"], s["status"]) for s in p["steps"]]


# --- Given an objective, a multi-step plan ---------------------------------------------------
def test_an_objective_chooses_the_lesson_and_is_the_plans_focus(client: TestClient) -> None:
    session = start(client, objective_id="obj_cell_relate")
    assert session["context"]["lesson_id"] == "lesson_cell_nucleus_mitochondria"
    assert session["context"]["objective_id"] == "obj_cell_relate"
    p = session["tutor"]["plan"]
    focus = [o for o in p["objectives"] if o["focus"]]
    assert [o["objective_id"] for o in focus] == ["obj_cell_relate"]
    assert len(p["objectives"]) == 3 and p["source"] == "authored" and p["fallback_reason"] is None
    assert statuses(p) == [
        ("intro", "done"), ("concept", "current"), ("concept", "upcoming"),
        ("practice", "upcoming"), ("recap", "upcoming"),
    ]  # fmt: skip
    first = p["steps"][1]
    assert first["goal"].startswith("Label the membrane")
    assert [(x["phase"], x["status"]) for x in first["phases"]] == [
        ("explain", "done"), ("demonstrate", "done"), ("check", "current"),
    ]  # fmt: skip
    assert p["resume_at"].startswith("Part 1 of 3, Inside an animal cell: your answer to")


@pytest.mark.parametrize(
    ("objective", "status"), [("obj_sle_solve_elimination", 422), ("obj_not_a_thing", 404)]
)
def test_an_objective_from_another_topic_or_unknown_is_refused(
    client: TestClient, objective: str, status: int
) -> None:
    r = client.post(
        f"{API}/instructor/sessions",
        json={"student_id": SARA, "context": {"topic_id": CELL, "objective_id": objective}},
    )
    assert r.status_code == status, r.text


# --- Teaches without per-step prompting, checks progress, finishes -----------------------------
def test_the_plan_moves_on_with_every_checked_answer_to_the_recap(client: TestClient) -> None:
    session = start(client, lesson_id="lesson_cell_nucleus_mitochondria")
    sid = session["session_id"]
    seen = [statuses(session["tutor"]["plan"])]
    for _ in range(30):
        message = say(client, sid, answer_key(client, sid))
        assert message["tutor"]["assessment"]["verdict"] == "correct"
        seen.append(statuses(plan(client, sid)))
        if message["tutor"]["phase"] == "completed":
            break
    # Each part was taught on its own (explained, shown, checked) after a right answer, with no
    # "next" from the student in between.
    assert ("concept", "current") in seen[0] and seen[-1] == [
        ("intro", "done"), ("concept", "done"), ("concept", "done"),
        ("practice", "done"), ("recap", "done"),
    ]  # fmt: skip
    currents = [next((i for i, s in enumerate(x) if s[1] == "current"), None) for x in seen]
    assert currents == sorted(c for c in currents if c is not None) + [None] * currents.count(None)
    assert plan(client, sid)["resume_at"].startswith("Lesson complete")


# --- Resumes at the saved step -----------------------------------------------------------------
def test_after_a_restart_the_same_student_resumes_at_the_same_step(tmp_path: Path) -> None:
    with TestClient(create_app(make_settings(tmp_path))) as first:
        session = start(first, lesson_id="lesson_cell_nucleus_mitochondria")
        sid = session["session_id"]
        say(first, sid, answer_key(first, sid))  # one right answer: part 1, next question
        before = plan(first, sid)
        pending = first.get(f"{API}/instructor/sessions/{sid}/tutor").json()["pending_question"]
    with TestClient(create_app(make_settings(tmp_path))) as again:  # a new server process
        restored = again.get(f"{API}/instructor/sessions/{sid}").json()
        assert restored["tutor"]["plan"] == before
        assert restored["tutor"]["pending_question"]["question_id"] == pending["question_id"]
        reply = say(again, sid, answer_key(again, sid))
        assert reply["tutor"]["assessment"]["verdict"] == "correct"


# --- Failure is visible ------------------------------------------------------------------------
def test_without_a_model_the_lesson_is_built_from_the_curriculum_and_says_why(
    client: TestClient,
) -> None:
    session = start(client)  # topic only: no authored lesson to use, so one must be planned
    p = session["tutor"]["plan"]
    assert p["source"] == "curriculum"
    assert p["fallback_reason"] == "no language model is configured"
    assert [s["kind"] for s in p["steps"]][:2] == ["intro", "concept"]


class _Model:
    def __init__(self, reply: Any) -> None:
        self.reply = reply
        self.prompts: list[str] = []

    def generate(self, *, system: str, messages: list[dict[str, Any]], **kw: Any) -> str:
        self.prompts.append(messages[-1]["content"])
        if isinstance(self.reply, Exception):
            raise self.reply
        return self.reply if isinstance(self.reply, str) else json.dumps(self.reply)


@pytest.mark.parametrize(
    ("reply", "reason"),
    [
        (RuntimeError("rate limited"), "the language model was unavailable (RuntimeError)"),
        ("{not json", "the planned lesson wasn't valid JSON"),
        (["a", "list"], "the planned lesson had the wrong shape"),
        ({"title": "x", "concepts": []}, "the planned lesson failed validation"),
    ],
)
def test_every_planning_failure_falls_back_with_a_reason(
    client: TestClient, reply: Any, reason: str
) -> None:
    topic = TopicDetail.model_validate(client.get(f"{API}/curriculum/topics/{CELL}").json())
    outcome = lesson_planner.plan(_Model(reply), topic, None)
    assert outcome.fallback_reason == reason
    assert outcome.blueprint.source == "curriculum" and outcome.blueprint.concepts


def test_the_planner_is_given_the_objective_to_plan_around(client: TestClient) -> None:
    topic = TopicDetail.model_validate(client.get(f"{API}/curriculum/topics/{CELL}").json())
    model = _Model({"title": "x"})
    lesson_planner.plan(model, topic, None, "Relate mitochondria to energy demand.")
    assert "Focus objective" in model.prompts[0]
    assert "Relate mitochondria to energy demand." in model.prompts[0]


# --- Long lessons keep their context -----------------------------------------------------------
class _Recorder:
    """Retells nothing (every beat keeps its built-in telling); records every system prompt."""

    def __init__(self) -> None:
        self.systems: list[str] = []

    def generate(self, *, system: str, messages: list[dict[str, Any]], **kw: Any) -> str:
        self.systems.append(system)
        return json.dumps({"text": "Okay.", "speech_text": "Okay.", "board": [], "beats": []})


def test_an_early_mistake_is_still_in_the_models_context_many_turns_later(
    tmp_path: Path,
) -> None:
    model = _Recorder()
    app = create_app(make_settings(tmp_path, llm_provider="groq", llm_api_key="test"))
    app.dependency_overrides[get_model_factory] = lambda: lambda _settings: model
    with TestClient(app) as c:
        sid = start(c, lesson_id="lesson_cell_nucleus_mitochondria")["session_id"]
        say(c, sid, "the nucleus, because it controls the cell")  # the classic mistake
        for text in ("what is DNA?", "can you slow down", "what is glucose?", "why?", "ok"):
            say(c, sid, text)
    last = model.systems[-1]
    assert "Lesson so far (turn 6)" in last
    assert "part 1 'Inside an animal cell': in progress" in last
    assert "mistakes:" in last and "nucleus" in last.split("mistakes:")[1].lower()


def test_lessons_saved_before_plans_existed_still_get_a_plan(client: TestClient) -> None:
    sid = start(client, lesson_id="lesson_cell_nucleus_mitochondria")["session_id"]
    with client.app.state.session_factory() as db:
        row = db.get(TutorSessionStateRow, sid)
        state = dict(row.state)
        del state["plan_meta"]
        row.state = state
        db.commit()
    p = plan(client, sid)
    assert p["source"] == "authored" and p["objectives"] == []
    assert [s["status"] for s in p["steps"]][:2] == ["done", "current"]

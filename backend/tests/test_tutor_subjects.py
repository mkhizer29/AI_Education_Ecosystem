"""Lessons beyond maths: Biology, Chemistry and Physics through the same lesson engine.

Runs offline (no language model) unless a test injects one. Covers the explicit lesson states,
answers of every kind (choice / number / short), misconceptions reaching memory and the teacher,
interruptions (wait, another example, skip), lesson planning for un-authored topics, and the
seed upgrade that adds new subjects to an existing database.
"""

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db.models import LessonRow, TutorSessionStateRow
from app.db.seed import seed_database
from app.domains.instructor.llm import get_model_factory
from app.domains.learning import curriculum_service
from app.domains.tutor import blueprint as bp_module
from app.domains.tutor.lesson_planner import plan_lesson
from app.main import create_app
from tests.conftest import make_settings

API = "/api/v1"
SARA = "stu_demo_sara"
LESSONS = {
    "biology": ("topic_photosynthesis", "lesson_ps_how_plants_make_food"),
    "chemistry": ("topic_balancing_equations", "lesson_be_balancing_intro"),
    "physics": ("topic_speed_distance_time", "lesson_sdt_speed_basics"),
}


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    with TestClient(create_app(make_settings(tmp_path))) as c:
        yield c


def start(client: TestClient, subject: str, **extra: Any) -> dict[str, Any]:
    topic, lesson = LESSONS[subject]
    r = client.post(f"{API}/instructor/sessions",
                    json={"student_id": SARA, "context": {"topic_id": topic, "lesson_id": lesson},
                          **extra})  # fmt: skip
    assert r.status_code == 201, r.text
    return r.json()


def say(client: TestClient, sid: str, text: str) -> dict[str, Any]:
    r = client.post(f"{API}/instructor/sessions/{sid}/messages",
                    json={"student_id": SARA, "text": text})  # fmt: skip
    assert r.status_code == 200, r.text
    turn = r.json()["instructor_message"]["tutor"]
    assert turn["events"][-1]["type"] == "await_input"
    return r.json()["instructor_message"]


def pending(client: TestClient, sid: str) -> dict[str, Any]:
    with client.app.state.session_factory() as db:
        return db.get(TutorSessionStateRow, sid).state["pending"]


def right_answer(p: dict[str, Any]) -> str:
    return p["key"]["check"]["answer"]


def test_catalog_has_four_subjects(client: TestClient) -> None:
    catalog = client.get(f"{API}/curriculum/catalog").json()
    names = {s["name"] for b in catalog["boards"] for q in b["qualifications"]
             for s in q["subjects"]}  # fmt: skip
    assert {"Mathematics", "Biology", "Chemistry", "Physics"} <= names


@pytest.mark.parametrize("subject", list(LESSONS))
def test_every_subject_runs_from_intro_to_recap(client: TestClient, subject: str) -> None:
    session = start(client, subject)
    opening = session["messages"][0]
    turn = opening["tutor"]
    assert turn["lesson_states"] == ["INTRO", "EXPLAIN", "DEMONSTRATE", "ASK", "WAIT_FOR_ANSWER"]
    assert session["tutor"]["lesson_title"]
    assert any(e["type"] == "write_board" for e in turn["events"])
    sid = session["session_id"]
    message = opening
    for _ in range(40):
        if message["tutor"]["phase"] == "completed":
            break
        message = say(client, sid, right_answer(pending(client, sid)))
        assert message["tutor"]["assessment"]["verdict"] == "correct", message["text"]
    final = message["tutor"]
    assert final["lesson_state"] == "RECAP" and final["move"] == "complete"
    assert "Recap" in message["text"] and "You've mastered" in message["text"]
    units = client.get(f"{API}/instructor/sessions/{sid}/tutor").json()["units"]
    assert units[-1]["title"] == "Independent practice"
    assert all(u["status"] == "mastered" for u in units)


def test_independent_practice_has_no_worked_example(client: TestClient) -> None:
    sid = start(client, "physics")["session_id"]
    message: dict[str, Any] = {}
    for _ in range(30):
        message = say(client, sid, right_answer(pending(client, sid)))
        if message["tutor"]["unit_title"] == "Independent practice":
            break
    states = message["tutor"]["lesson_states"]
    assert "EXPLAIN" in states and "DEMONSTRATE" not in states and states[-1] == "WAIT_FOR_ANSWER"


def test_wrong_number_maps_to_misconception_and_reaches_teacher(client: TestClient) -> None:
    sid = start(client, "physics")["session_id"]
    p = pending(client, sid)
    inverted = next(m["match"] for m in p["key"]["check"]["mistakes"]
                    if m.get("misconception_id") == "misc_sdt_inverted")  # fmt: skip
    message = say(client, sid, f"I got {inverted} m/s")
    turn = message["tutor"]
    assert turn["assessment"]["verdict"] == "incorrect"
    assert turn["assessment"]["misconception"]["misconception_id"] == "misc_sdt_inverted"
    assert turn["lesson_states"][:2] == ["EVALUATE", "REMEDIATE_OR_ADVANCE"]
    assert "distance" in message["text"].lower()
    memory = client.get(f"{API}/students/{SARA}/topics/topic_speed_distance_time/"
                        "learning-memory").json()  # fmt: skip
    assert memory["misconceptions"][0]["misconception_id"] == "misc_sdt_inverted"
    evidence = client.get(f"{API}/students/{SARA}/topics/topic_speed_distance_time/evidence")
    assert evidence.json()["misconceptions"][0]["tutor_occurrences"] == 1


def test_choice_answers_by_letter_text_or_number(client: TestClient) -> None:
    sid = start(client, "biology")["session_id"]
    p = pending(client, sid)
    assert p["kind"] == "bp_choice"
    letter = "ABCD"[p["choices"].index(right_answer(p))]
    assert say(client, sid, letter)["tutor"]["assessment"]["verdict"] == "correct"


def test_short_answer_soil_misconception(client: TestClient) -> None:
    sid = start(client, "biology")["session_id"]
    # Answer the opening choice question, then the short-answer carbon question.
    for _ in range(4):
        p = pending(client, sid)
        if p["kind"] == "bp_short" and "carbon" in p["prompt"]:
            break
        say(client, sid, right_answer(p))
    else:
        pytest.skip("carbon question not reached in this order")
    turn = say(client, sid, "from the soil")["tutor"]
    assert turn["assessment"]["misconception"]["misconception_id"] == "misc_ps_food_from_soil"


def test_interruptions_wait_another_example_and_skip(client: TestClient) -> None:
    session = start(client, "chemistry")
    sid = session["session_id"]
    qid = session["tutor"]["pending_question"]["question_id"]

    wait = say(client, sid, "wait")["tutor"]
    assert wait["move"] == "pause" and wait["lesson_states"] == ["WAIT_FOR_ANSWER"]
    assert wait["awaiting_question_id"] == qid  # still waiting on the same question

    example = say(client, sid, "give me another example")["tutor"]
    assert example["move"] == "example"
    assert example["lesson_states"][-3:] == ["DEMONSTRATE", "ASK", "WAIT_FOR_ANSWER"]
    assert example["awaiting_question_id"] == qid

    skipped = say(client, sid, "skip")["tutor"]
    assert skipped["move"] == "skip" and skipped["unit_index"] == 1
    assert "EXPLAIN" in skipped["lesson_states"]
    units = client.get(f"{API}/instructor/sessions/{sid}/tutor").json()["units"]
    assert units[0]["status"] == "needs_review"


def test_refresh_resumes_same_question(client: TestClient) -> None:
    session = start(client, "biology")
    sid = session["session_id"]
    say(client, sid, "hint please")
    qid = pending(client, sid)["question_id"]
    again = client.get(f"{API}/instructor/sessions/{sid}").json()
    assert again["tutor"]["pending_question"]["question_id"] == qid
    assert again["tutor"]["lesson_title"] == "How plants make their own food"


# --- Lesson planning for topics without an authored lesson ------------------------------------
class PlannerModel:
    def __init__(self, output: Any) -> None:
        self.output = output
        self.calls: list[dict[str, Any]] = []

    def generate(
        self,
        *,
        system: str,
        messages: list[dict[str, Any]],
        schema: dict[str, Any] | None = None,
        max_tokens: int | None = None,
    ) -> str:
        self.calls.append({"schema": schema, "user": messages[-1]["content"]})
        if schema is None:  # a normal tutor turn: let the built-in wording be used
            raise RuntimeError("phrasing not needed in this test")
        return self.output if isinstance(self.output, str) else json.dumps(self.output)


PLAN = {
    "title": "Speed, the quick version",
    "welcome": {"text": "Ever wondered how fast a snail is?"},
    "concepts": [{
        "unit_id": "Speed basics!", "title": "Speed", "concept_id": "concept_sdt_speed",
        "goal": "Find speed.", "explain": {"text": "Speed is distance divided by time.",
                                           "board": [{"type": "write_text", "text": "s = d / t"}]},
        "examples": [{"text": "10 m in 2 s is 5 m/s."}],
        "checks": [{"kind": "choice", "prompt": "Speed equals?", "answer": "B",
                    "choices": ["time / distance", "distance / time"],
                    "solution": {"text": "distance / time"},
                    "mistakes": [{"match": "time / distance", "feedback": "Flipped!",
                                  "misconception_id": "misc_sdt_inverted"}]}],
    }],
    "practice": [{"kind": "number", "prompt": "20 m in 4 s?", "answer": "5", "unit": "m/s",
                  "solution": {"text": "20 / 4 = 5"}}],
    "recap": {"text": "Speed is distance over time."},
}  # fmt: skip


def _planner_client(tmp_path: Path, model: PlannerModel, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr("app.domains.tutor.packs.load_authored", lambda _lesson_id: None)
    app = create_app(make_settings(tmp_path, llm_provider="groq", llm_api_key="test"))
    app.dependency_overrides[get_model_factory] = lambda: lambda _settings: model
    return TestClient(app)


def test_planned_lesson_for_unauthored_topic(tmp_path, monkeypatch) -> None:
    model = PlannerModel(PLAN)
    with _planner_client(tmp_path, model, monkeypatch) as c:
        session = start(c, "physics")
        assert session["tutor"]["lesson_title"] == "Speed, the quick version"
        assert model.calls[0]["schema"] is not None
        assert "misc_sdt_inverted" in model.calls[0]["user"]  # curriculum IDs are given
        with c.app.state.session_factory() as db:
            stored = db.get(TutorSessionStateRow, session["session_id"]).state["blueprint"]
        assert stored["source"] == "generated"
        assert stored["concepts"][0]["unit_id"] == "unit_speed_basics_"  # cleaned to a valid ID
        # The letter answer "B" was repaired to the option text.
        assert stored["concepts"][0]["checks"][0]["answer"] == "distance / time"
        turn = say(c, session["session_id"], "time / distance")["tutor"]
        assert turn["assessment"]["misconception"]["misconception_id"] == "misc_sdt_inverted"


@pytest.mark.parametrize("bad", ["{not json", {"title": "x"}, json.dumps({"concepts": []})])
def test_bad_plans_fall_back_to_the_curriculum(tmp_path, monkeypatch, bad) -> None:
    with _planner_client(tmp_path, PlannerModel(bad), monkeypatch) as c:
        session = start(c, "physics")
        turn = session["messages"][0]["tutor"]
        assert turn["lesson_state"] == "WAIT_FOR_ANSWER"
        with c.app.state.session_factory() as db:
            stored = db.get(TutorSessionStateRow, session["session_id"]).state["blueprint"]
        assert stored["source"] == "curriculum"


def test_plan_without_model_uses_curriculum(client: TestClient) -> None:
    with client.app.state.session_factory() as db:
        topic = curriculum_service.get_topic(db, "topic_photosynthesis")
    blueprint = plan_lesson(None, topic, None)
    assert blueprint.source == "curriculum"
    assert [c.concept_id for c in blueprint.concepts] == [c.concept_id for c in topic.concepts]


def test_authored_lessons_validate_and_mark_their_own_answers() -> None:
    for _, lesson in LESSONS.values():
        blueprint = bp_module.load_authored(lesson)
        assert blueprint is not None
        for check in [*(k for c in blueprint.concepts for k in c.checks), *blueprint.practice]:
            assert bp_module.assess_check(check, check.answer).verdict == "correct"
            for mistake in check.mistakes:
                assert bp_module.assess_check(check, mistake.match).verdict != "correct"


# --- Seed upgrade -------------------------------------------------------------------------------
def test_seed_adds_new_curriculum_to_an_existing_database(client: TestClient) -> None:
    engine = client.app.state.engine
    assert seed_database(engine) is False  # nothing missing
    with client.app.state.session_factory() as db:
        db.delete(db.get(LessonRow, "lesson_sdt_speed_basics"))
        db.commit()
    assert seed_database(engine) is True  # the missing lesson is added back, nothing else
    with client.app.state.session_factory() as db:
        assert db.scalar(select(LessonRow).where(LessonRow.id == "lesson_sdt_speed_basics"))

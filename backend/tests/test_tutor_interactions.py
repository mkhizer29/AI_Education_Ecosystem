"""Answering on the board: what the classroom is told about each question, that it never contains
the answer, and that widget answers go through the adaptive engine exactly once."""

import json
from collections.abc import Iterator
from pathlib import Path
from random import Random
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.db.models import TutorSessionStateRow
from app.domains.tutor import blueprint as bp
from app.domains.tutor.topics import sle
from app.main import create_app
from tests.conftest import make_settings

API = "/api/v1"
SARA = "stu_demo_sara"
BIO = {"topic_id": "topic_cell_structure", "lesson_id": "lesson_cell_nucleus_mitochondria"}
SLE = {
    "topic_id": "topic_simultaneous_linear_equations",
    "lesson_id": "lesson_sle_elimination_intro",
}


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    with TestClient(create_app(make_settings(tmp_path))) as c:
        yield c


def start(client: TestClient, context: dict[str, str], **prefs: Any) -> dict[str, Any]:
    body: dict[str, Any] = {"student_id": SARA, "context": context}
    if prefs:
        body["preferences"] = prefs
    r = client.post(f"{API}/instructor/sessions", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def post(client: TestClient, sid: str, text: str, question_id: str | None = None):
    body = {"student_id": SARA, "text": text}
    if question_id:
        body["question_id"] = question_id
    return client.post(f"{API}/instructor/sessions/{sid}/messages", json=body)


def state(client: TestClient, sid: str) -> dict[str, Any]:
    with client.app.state.session_factory() as db:
        return db.get(TutorSessionStateRow, sid).state


def unit(client: TestClient, sid: str) -> dict[str, Any]:
    s = state(client, sid)
    return s["units"][s["unit_index"]]


# --- What the classroom is told ----------------------------------------------------------------
@pytest.mark.parametrize("difficulty", ["easy", "medium", "hard"])
def test_every_maths_question_says_how_to_answer_it(difficulty: str) -> None:
    pack = sle.SimultaneousEquationsPack()
    kinds = {
        u.unit_id: pack.make_question(u.unit_id, difficulty, Random(3), None).interaction["kind"]
        for u in pack.units()
    }
    assert kinds == {
        sle.U_MEANING: "true_false",
        sle.U_ADD: "equation",
        sle.U_BACK: "number",
        sle.U_SUB: "equation",
        sle.U_SCALE: "equation",
        sle.U_SOLVE: "values",
    }


def test_authored_questions_get_the_matching_widget() -> None:
    lesson = bp.load_authored(BIO["lesson_id"])
    checks = [*(k for c in lesson.concepts for k in c.checks), *lesson.practice]
    kinds = {k.kind: bp._spec("unit_x", k, "easy").interaction["kind"] for k in checks}
    assert kinds == {"short": "short_text", "choice": "choice", "label": "label_diagram"}


def test_true_false_choices_become_two_buttons() -> None:
    check = bp.Check(kind="choice", prompt="Is it?", choices=["True", "False"], answer="True",
                     solution=bp.Block(text="True."))  # fmt: skip
    assert bp._spec("unit_x", check, "easy").interaction == {"kind": "true_false"}


def label_check() -> bp.Check:
    lesson = bp.load_authored(BIO["lesson_id"])
    return next(k for k in lesson.practice if k.kind == "label")


def test_a_diagram_question_never_names_its_parts() -> None:
    spec = bp._spec("unit_x", label_check(), "easy")
    wire = json.dumps({"i": spec.interaction, "c": spec.choices, "p": spec.prompt}).lower()
    for name in ("nucleus", "mitochond", "cytoplasm", "membrane"):
        assert name not in wire, f"'{name}' gives the answer away"
    letters = [t["value"] for t in spec.interaction["targets"]]
    assert letters == spec.choices == ["A", "B", "C"][: len(letters)]
    part_ids = {p["id"] for p in spec.interaction["visual"]["parts"]}
    assert {t["part_id"] for t in spec.interaction["targets"]} <= part_ids


def test_a_diagram_answer_is_marked_by_letter_or_by_name() -> None:
    check = label_check()
    names = [t.names[0] for t in check.targets]
    right = "ABCDEF"[names.index(check.answer)]
    wrong = "ABCDEF"[names.index("Nucleus")]
    assert bp.assess_check(check, right).verdict == "correct"
    assert bp.assess_check(check, "it's the mitochondria").verdict == "correct"
    hit = bp.assess_check(check, wrong)
    assert hit.verdict == "incorrect" and hit.misconception_id == "misc_cell_nucleus_energy"
    assert bp.assess_check(check, "dunno that one").verdict == "unclear"


@pytest.mark.parametrize("seed", range(12))
def test_a_graph_question_shows_the_lines_but_not_the_crossing_point(seed: int) -> None:
    pack = sle.SimultaneousEquationsPack()
    q = pack.visual_question(sle.U_MEANING, "medium", Random(seed))
    visual = q.interaction["visual"]
    assert q.interaction["kind"] == "graph_point" and visual["points"] == []
    assert len(visual["functions"]) == 2
    x, y = q.key["x"], q.key["y"]
    assert all(lo <= v <= hi for v, (lo, hi) in ((x, visual["x_range"]), (y, visual["y_range"])))
    assert pack.assess(q, f"x = {x}, y = {y}").verdict == "correct"
    assert pack.assess(q, f"({x}, {y})").verdict == "correct"
    assert pack.assess(q, f"x = {x + 1}, y = {y - 1}").verdict == "incorrect"
    assert pack.visual_question(sle.U_SOLVE, "easy", Random(seed)) is None


def test_taught_visually_means_answered_on_the_graph(client: TestClient) -> None:
    session = start(client, SLE, teaching_style="visual")
    question = session["tutor"]["pending_question"]
    assert question["interaction"]["kind"] == "graph_point"
    assert "key" not in question
    key = state(client, session["session_id"])["pending"]["key"]
    r = post(client, session["session_id"], f"x = {key['x']}, y = {key['y']}",
             question["question_id"])  # fmt: skip
    assert r.json()["instructor_message"]["tutor"]["assessment"]["verdict"] == "correct"


# --- Widget answers go through the engine ------------------------------------------------------
def test_a_widget_answer_is_an_answer_even_if_it_reads_like_a_request(client: TestClient) -> None:
    session = start(client, BIO)
    sid, qid = session["session_id"], session["tutor"]["pending_question"]["question_id"]
    # Typed in chat this would be a question back to the tutor; in the answer box it is the answer.
    r = post(client, sid, "why, the mitochondria: respiration releases energy", qid)
    assert r.json()["instructor_message"]["tutor"]["assessment"]["verdict"] == "correct"


@pytest.mark.parametrize(
    ("text", "intent"), [("I don't know", "dont_know"), ("give me a hint", "ask_hint")]
)
def test_requests_typed_into_the_widget_still_work(
    client: TestClient, text: str, intent: str
) -> None:
    session = start(client, BIO)
    sid, qid = session["session_id"], session["tutor"]["pending_question"]["question_id"]
    turn = post(client, sid, text, qid).json()["instructor_message"]["tutor"]
    assert turn["assessment"]["intent"] == intent and turn["move"] == "hint"
    assert unit(client, sid)["mastery"] == session["tutor"]["units"][0]["mastery"]


def test_repeated_submission_is_refused_and_marked_only_once(client: TestClient) -> None:
    session = start(client, BIO)
    sid, qid = session["session_id"], session["tutor"]["pending_question"]["question_id"]
    first = post(client, sid, "the nucleus, because it controls the cell", qid)
    assert first.status_code == 200
    before = json.dumps(state(client, sid), sort_keys=True)
    again = post(client, sid, "the nucleus, because it controls the cell", qid)
    assert again.status_code == 409
    error = again.json()["error"]
    assert error["code"] == "conflict" and error["details"]["reason"] == "stale_question"
    assert json.dumps(state(client, sid), sort_keys=True) == before, "nothing was marked twice"
    memory = client.get(f"{API}/students/{SARA}/topics/{BIO['topic_id']}/learning-memory").json()
    assert memory["misconceptions"][0]["occurrences"] == 1


def test_question_ids_from_another_session_are_refused(client: TestClient) -> None:
    one, two = start(client, BIO), start(client, BIO)
    other = two["tutor"]["pending_question"]["question_id"]
    assert post(client, one["session_id"], "mitochondria", other).status_code == 409


# --- Explaining differently --------------------------------------------------------------------
def test_explaining_again_never_repeats_the_same_words(client: TestClient) -> None:
    session = start(client, BIO)
    sid = session["session_id"]
    said = []
    for _ in range(2):
        message = post(client, sid, "I don't understand").json()["instructor_message"]
        assert message["tutor"]["move"] == "reteach"
        said.append(message["tutor"]["strategy"])
    assert len(set(said)) == 2 and "step_by_step" not in said


def test_asking_for_a_picture_gets_the_picture(client: TestClient) -> None:
    session = start(client, SLE)
    for _ in range(2):  # asking again still gets the picture, not some other style
        r = post(client, session["session_id"], "show me a picture")
        message = r.json()["instructor_message"]
        assert message["tutor"]["strategy"] == "visual"
        assert any(a["type"] == "plot_function" for a in message["whiteboard_actions"])


def test_pace_changes_explanation_depth_and_preserves_the_pending_question(
    client: TestClient,
) -> None:
    session = start(client, BIO)
    sid = session["session_id"]
    question_id = session["tutor"]["pending_question"]["question_id"]
    url = f"{API}/instructor/sessions/{sid}"
    for pace, includes_example in [("slower", True), ("faster", False)]:
        changed = client.patch(f"{url}/tutor", json={"student_id": SARA, "pace": pace})
        assert changed.status_code == 200
        post(client, sid, "wait").raise_for_status()
        restored = client.get(url).json()["tutor"]
        assert restored["pending_question"]["question_id"] == question_id
        assert restored["preferences"]["pace"] == pace
        response = post(client, sid, "explain it differently")
        response.raise_for_status()
        turn = response.json()["instructor_message"]["tutor"]
        assert turn["awaiting_question_id"] == question_id
        assert (turn["assessment"] or {}).get("verdict") is None  # nothing was marked
        assert ("DEMONSTRATE" in turn["lesson_states"]) == includes_example

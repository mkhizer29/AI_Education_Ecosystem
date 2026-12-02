"""The board builds organised revision notes while the tutor teaches.

Intro: "Today's lesson" with the numbered parts. Each idea: its title as a heading and bullet key
points written beside the drawing they go with. End: a "Recap" heading with short bullets. Notes
use the curriculum's terms, survive every personality's retelling, and also come out of planned
and curriculum-built lessons.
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
from app.domains.tutor import blueprint, compose, delivery
from app.domains.tutor.lesson_planner import _clean
from app.domains.tutor.topics.base import Explanation
from app.main import create_app
from tests.conftest import make_settings

API = "/api/v1"
SARA = "stu_demo_sara"
BIO = ("topic_cell_structure", "lesson_cell_nucleus_mitochondria")
PERSONALITIES = list(delivery.DELIVERY)
FILLER = ("let's", "okay", "so,", "basically", "girl", "honey", "!", "?")


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    with TestClient(create_app(make_settings(tmp_path))) as c:
        yield c


def start(client: TestClient, pid: str = "supportive_friend", lesson=BIO) -> dict[str, Any]:
    r = client.post(
        f"{API}/instructor/sessions",
        json={
            "student_id": SARA,
            "context": {"topic_id": lesson[0], "lesson_id": lesson[1]},
            "preferences": {"personality": pid, "intensity": 3},
        },
    )
    assert r.status_code == 201, r.text
    return r.json()


def say(client: TestClient, sid: str, text: str) -> dict[str, Any]:
    r = client.post(
        f"{API}/instructor/sessions/{sid}/messages", json={"student_id": SARA, "text": text}
    )
    assert r.status_code == 200, r.text
    return r.json()["instructor_message"]


def notes(message: dict[str, Any]) -> list[tuple[str, str]]:
    return [(a["style"], a["text"]) for a in message["whiteboard_actions"]
            if a["type"] == "write_text" and a.get("style")]  # fmt: skip


def test_the_opening_board_is_organised_revision_notes(client: TestClient) -> None:
    message = start(client)["messages"][0]
    actions = message["whiteboard_actions"]
    texts = [a.get("text") for a in actions]
    # Intro: the plan, numbered.
    at = texts.index("Today's lesson")
    assert actions[at]["style"] == "heading"
    agenda = ["1. Inside an animal cell", "2. More energy, more mitochondria"]
    assert texts[at + 1 : at + 3] == agenda
    # The idea: heading, then a bullet straight after each part of the cell is drawn.
    assert ("heading", "Inside an animal cell") in notes(message)
    order = [
        a["parts"][-1].get("label") or a["parts"][-1]["id"] if a["type"] == "draw_figure"
        else a.get("text")
        for a in actions[at + 3 :]
    ]  # fmt: skip
    expected = [
        "Inside an animal cell",
        "Cell membrane",
        "Cell membrane: controls what enters and leaves the cell",
        "Cytoplasm",
        "Cytoplasm: jelly where most chemical reactions happen",
        "Nucleus",
        "Nucleus: contains DNA (genetic material) and controls the cell",
        "Mitochondrion",
        "Mitochondria: site of aerobic respiration, releasing energy from glucose",
        "Exam point: nucleus = control, mitochondria = energy",
    ]
    assert order[: len(expected)] == expected
    # Notes are revision notes, not chat: no filler, no questions.
    for _style, text in notes(message):
        assert not any(f in text.lower() for f in FILLER), text


def test_each_bullet_is_written_in_the_beat_that_explains_it(client: TestClient) -> None:
    message = start(client)["messages"][0]
    by_id = {a["action_id"]: a for a in message["whiteboard_actions"]}
    spoken = {e["beat"]: e["text"] for e in message["tutor"]["events"] if e["type"] == "speak"}
    for event in message["tutor"]["events"]:
        action = by_id.get(event.get("action_id", ""))
        if action and action.get("style") == "bullet" and ":" in action["text"]:
            name = action["text"].split(":")[0].lower().removesuffix("ondria")
            if name.startswith("exam"):
                continue
            said = spoken[event["beat"]]
            assert name[:6] in said.lower(), (action["text"], said)


def test_the_plan_is_said_before_the_first_idea_and_nothing_is_asked_before_it_is_taught(
    client: TestClient,
) -> None:
    message = start(client)["messages"][0]
    lines = [e["text"] for e in message["tutor"]["events"] if e["type"] == "speak"]
    plan = next(i for i, t in enumerate(lines) if "First, inside an animal cell." in t)
    explain = next(i for i, t in enumerate(lines) if "cell membrane" in t)
    hook = next(i for i, t in enumerate(lines) if "30 trillion" in t)
    assert hook < plan < explain < len(lines) - 1
    asked = [e for e in message["tutor"]["events"] if e["type"] == "ask_question"]
    assert len(asked) == 1 and message["tutor"]["events"].index(asked[0]) > len(lines)


def test_the_recap_is_a_page_of_short_bullets(client: TestClient) -> None:
    session = start(client)
    sid = session["session_id"]
    message = session["messages"][0]
    for _ in range(30):
        if message["tutor"]["phase"] == "completed":
            break
        with client.app.state.session_factory() as db:
            answer = db.get(TutorSessionStateRow, sid).state["pending"]["key"]["check"]["answer"]
        message = say(client, sid, answer)
    actions = message["whiteboard_actions"]
    clear = max(i for i, a in enumerate(actions) if a["type"] == "clear")
    after = [(a.get("style"), a.get("text")) for a in actions[clear + 1 :]]
    assert after == [
        ("heading", "Recap"),
        ("bullet", "Nucleus → DNA → control"),
        ("bullet", "Mitochondria → aerobic respiration → energy released"),
        ("bullet", "More energy needed → more mitochondria"),
    ]


def test_maths_keeps_its_worked_steps(client: TestClient) -> None:
    message = start(
        client, lesson=("topic_simultaneous_linear_equations", "lesson_sle_elimination_intro")
    )["messages"][0]
    assert sum(a["type"] == "write_math" for a in message["whiteboard_actions"]) >= 3


# --- Every board action survives the personality's retelling -----------------------------------
class Performer:
    """Retells every line in character (a faithful retelling, so most beats are used)."""

    def generate(self, *, system: str, messages: list[dict[str, Any]], **kw: Any) -> str:
        try:
            lines = json.loads(messages[-1]["content"])["lines"]
        except (ValueError, KeyError, TypeError):
            lines = []
        beats = [{"id": x["id"], "text": f"Okay so get this, honestly. {x['plain']} Unreal."}
                 for x in lines]  # fmt: skip
        return json.dumps({"text": "Settle in, this one's good.", "beats": beats})


def board_and_events(message: dict[str, Any]) -> tuple[list[Any], list[Any]]:
    events = [{k: v for k, v in e.items() if k != "event_id"} for e in message["tutor"]["events"]
              if e["type"] in ("write_board", "draw_diagram", "highlight", "plot_graph",
                               "clear_board", "ask_question")]  # fmt: skip
    for e in events:  # fresh ids and times per session; the question itself must match
        if e["type"] == "ask_question":
            e["question"] = {k: v for k, v in e["question"].items()
                             if k not in ("question_id", "asked_at")}  # fmt: skip
    return message["whiteboard_actions"], events


@pytest.mark.parametrize("pid", PERSONALITIES)
def test_board_actions_and_draw_events_survive_every_personality_retelling(
    tmp_path: Path, pid: str
) -> None:
    def run(model: Any, folder: str) -> list[tuple[list[Any], list[Any]]]:
        settings = make_settings(tmp_path / folder, llm_provider="groq", llm_api_key="test")
        app = create_app(settings)
        app.dependency_overrides[get_model_factory] = lambda: lambda _settings: model
        with TestClient(app) as c:
            session = start(c, pid)
            sid = session["session_id"]
            # opening (cell figure + notes), then the nucleus mistake (comparison figure)
            turns = [session["messages"][0], say(c, sid, "the nucleus, because it controls it")]
        return [board_and_events(m) for m in turns]

    offline, retold = run(None, "plain"), run(Performer(), "told")
    assert retold == offline
    remediation_figure = [a for a in retold[1][0] if a["type"] == "draw_figure"]
    labels = [p["label"] for a in remediation_figure for p in a["parts"]]
    assert labels == ["Mitochondrion: energy", "Nucleus: control"]
    beats = {e["beat"] for e in retold[0][1] if "beat" in e}
    assert len(beats) >= 5, "drawing is spread over the explanation, not dumped at once"


# --- Planned and curriculum-built lessons ------------------------------------------------------
def test_with_notes_puts_the_heading_first_and_bullets_beside_their_drawing() -> None:
    exp = Explanation("A. B. C.", "A. B. C.", [
        {"type": "draw_figure", "ref": "f", "parts": []},
        {"type": "write_math", "latex": "x"},
        {"type": "highlight", "target_ref": "f"},
    ])  # fmt: skip
    notes_ = [
        {"type": "write_text", "text": "Title", "style": "heading"},
        {"type": "write_text", "text": "one", "style": "bullet"},
        {"type": "write_text", "text": "two", "style": "bullet"},
    ]
    board = compose.with_notes(exp, notes_).board
    assert [a.get("text") or a["type"] for a in board] == [
        "Title", "draw_figure", "one", "write_math", "highlight", "two"
    ]  # fmt: skip
    assert len(compose._board_groups(board)) == 2, "bullets join their drawing's beat"


def test_curriculum_fallback_lessons_get_notes_from_the_curriculum(client: TestClient) -> None:
    r = client.get(f"{API}/curriculum/topics/topic_cell_structure")
    topic = TopicDetail.model_validate(r.json())
    bp = blueprint.from_curriculum(topic, None, None)
    pack = blueprint.BlueprintPack(bp)
    for concept in bp.concepts:
        assert concept.key_points and all(len(p) <= 110 for p in concept.key_points)
        heading, *bullets = pack.notes(concept.unit_id)
        assert heading == {"type": "write_text", "text": concept.title, "style": "heading"}
        assert bullets and all(b["style"] == "bullet" for b in bullets)
    recap = pack.recap().board
    assert recap[0]["text"] == "Recap" and all(a["style"] == "bullet" for a in recap[1:])


def test_planned_lessons_keep_only_usable_key_points(client: TestClient) -> None:
    topic = TopicDetail.model_validate(client.get(f"{API}/curriculum/topics/{BIO[0]}").json())
    concept = {
        "unit_id": "unit_a", "title": "A", "goal": "g", "explain": {"text": "t"},
        "examples": [{"text": "e"}],
        "checks": [{"kind": "short", "prompt": "p", "answer": "a", "solution": {"text": "s"}}],
        "key_points": ["Osmosis: water moves across a membrane", "x" * 300, 7, "  spaced   out "],
    }  # fmt: skip
    data = _clean({"concepts": [concept], "practice": []}, topic, "lesson_x")
    assert data["concepts"][0]["key_points"] == [
        "Osmosis: water moves across a membrane", "spaced out"
    ]  # fmt: skip

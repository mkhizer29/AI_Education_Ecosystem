"""FYP-27: saved lessons, transcripts and continuity.

The same student finds their lessons again, resumes one at the exact step, and reads a notebook
for it (board notes, summary with fixed mistakes, transcript, own notes). Nobody else can.
"""

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.db.models import TutorSessionStateRow
from app.main import create_app
from tests.conftest import make_settings

API = "/api/v1"
SARA, ALI = "stu_demo_sara", "stu_demo_ali"
CELL = {"topic_id": "topic_cell_structure", "lesson_id": "lesson_cell_nucleus_mitochondria"}
SLE = {
    "topic_id": "topic_simultaneous_linear_equations",
    "lesson_id": "lesson_sle_elimination_intro",
}


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    with TestClient(create_app(make_settings(tmp_path))) as c:
        yield c


def start(client: TestClient, context: dict[str, str], student: str = SARA, **kw: Any) -> str:
    r = client.post(
        f"{API}/instructor/sessions", json={"student_id": student, "context": context, **kw}
    )
    assert r.status_code == 201, r.text
    return r.json()["session_id"]


def say(client: TestClient, sid: str, text: str, student: str = SARA) -> dict[str, Any]:
    r = client.post(
        f"{API}/instructor/sessions/{sid}/messages", json={"student_id": student, "text": text}
    )
    assert r.status_code == 200, r.text
    return r.json()["instructor_message"]


def answer(client: TestClient, sid: str) -> dict[str, Any]:
    with client.app.state.session_factory() as db:
        key = db.get(TutorSessionStateRow, sid).state["pending"]["key"]["check"]["answer"]
    return say(client, sid, key)


def review(client: TestClient, sid: str, student: str = SARA) -> dict[str, Any]:
    r = client.get(f"{API}/instructor/sessions/{sid}/review", params={"student_id": student})
    assert r.status_code == 200, r.text
    return r.json()


def lessons(client: TestClient, student: str = SARA) -> list[dict[str, Any]]:
    r = client.get(f"{API}/instructor/students/{student}/lessons")
    assert r.status_code == 200, r.text
    return r.json()["lessons"]


# --- Saved lessons -----------------------------------------------------------------------------
def test_saved_lessons_are_the_students_own_most_recent_first(client: TestClient) -> None:
    cell = start(client, CELL)
    sle = start(client, SLE)
    start(client, CELL, ALI)  # someone else's
    start(client, CELL, mode="chat")  # a chat, not a lesson
    say(client, cell, "the nucleus, because it controls the cell")  # cell is now the latest
    listed = lessons(client)
    assert [x["session_id"] for x in listed] == [cell, sle]
    first = listed[0]
    assert first["title"] == "The nucleus and mitochondria"
    assert first["topic_name"] == "Cell structure" and first["status"] == "in_progress"
    assert first["progress"] == {"parts_done": 0, "parts_total": 3, "percent": 0}
    assert first["resume_at"].startswith("Part 1 of 3, Inside an animal cell: your answer to")
    assert first["has_my_notes"] is False
    assert not {cell, sle} & {x["session_id"] for x in lessons(client, ALI)}


def test_a_finished_lesson_is_listed_as_completed(client: TestClient) -> None:
    sid = start(client, CELL)
    for _ in range(30):
        if answer(client, sid)["tutor"]["phase"] == "completed":
            break
    done = lessons(client)[0]
    assert done["status"] == "completed"
    assert done["progress"] == {"parts_done": 3, "parts_total": 3, "percent": 100}
    assert done["resume_at"].startswith("Lesson complete")


# --- The notebook ------------------------------------------------------------------------------
def test_the_notebook_has_the_boards_notes_merged_into_sections(client: TestClient) -> None:
    sid = start(client, CELL)
    for _ in range(30):
        if answer(client, sid)["tutor"]["phase"] == "completed":
            break
    notes = {s["heading"]: s["points"] for s in review(client, sid)["notes"]}
    assert list(notes)[:3] == ["Today's lesson", "Inside an animal cell",
                               "More energy, more mitochondria"]  # fmt: skip
    agenda = ["1. Inside an animal cell", "2. More energy, more mitochondria"]
    assert notes["Today's lesson"] == agenda
    assert (
        "Nucleus: contains DNA (genetic material) and controls the cell"
        in notes["Inside an animal cell"]
    )
    assert notes["Recap"] == [
        "Nucleus → DNA → control",
        "Mitochondria → aerobic respiration → energy released",
        "More energy needed → more mitochondria",
    ]
    assert all(len(p) == len(set(p)) for p in notes.values()), "no repeated bullets"


def test_maths_lessons_keep_their_worked_lines_per_part(client: TestClient) -> None:
    sid = start(client, SLE)
    sections = review(client, sid)["notes"]
    assert sections and any("$" in p for s in sections for p in s["points"])


def test_mistakes_are_kept_with_the_right_idea_but_never_spoil_an_open_question(
    client: TestClient,
) -> None:
    sid = start(client, CELL)
    say(client, sid, "glucose")  # wrong, and the same question stays open (hint ladder)
    open_ = review(client, sid)["summary"]["corrections"]
    assert open_[0]["your_answer"] == "glucose" and open_[0]["solution"] is None
    say(client, sid, "the nucleus, because it controls the cell")  # the classic misconception
    answer(client, sid)
    summary = review(client, sid)["summary"]
    fixed = summary["corrections"][-1]
    assert fixed["misconception"] and "nucleus" in fixed["misconception"].lower()
    assert fixed["feedback"].startswith("You're right that the nucleus controls the cell")
    assert fixed["solution"].startswith("The mitochondria.")
    assert summary["questions_answered"] == 3 and summary["correct_answers"] == 1


def test_the_transcript_plan_and_own_notes_come_back_for_the_same_student(
    client: TestClient,
) -> None:
    sid = start(client, CELL)
    say(client, sid, "what is DNA?")
    r = client.put(
        f"{API}/instructor/sessions/{sid}/my-notes",
        json={"student_id": SARA, "text": "Nucleus = control.\nMitochondria = energy!"},
    )
    assert r.status_code == 200, r.text
    book = review(client, sid)
    assert [line["role"] for line in book["transcript"]] == ["instructor", "student", "instructor"]
    assert book["transcript"][1]["text"] == "what is DNA?"
    assert book["my_notes"] == "Nucleus = control.\nMitochondria = energy!"
    assert book["my_notes_updated_at"] is not None
    assert book["plan"]["resume_at"] == lessons(client)[0]["resume_at"]
    assert lessons(client)[0]["has_my_notes"] is True
    client.put(f"{API}/instructor/sessions/{sid}/my-notes", json={"student_id": SARA, "text": ""})
    assert review(client, sid)["my_notes"] == "" and lessons(client)[0]["has_my_notes"] is False


# --- Continuity and privacy --------------------------------------------------------------------
def test_reconnecting_from_another_device_resumes_at_the_same_question(tmp_path: Path) -> None:
    with TestClient(create_app(make_settings(tmp_path))) as phone:
        sid = start(phone, CELL)
        answer(phone, sid)
        pending = phone.get(f"{API}/instructor/sessions/{sid}/tutor").json()["pending_question"]
    with TestClient(create_app(make_settings(tmp_path))) as laptop:  # nothing in its storage
        found = lessons(laptop)[0]
        assert found["session_id"] == sid
        restored = laptop.get(f"{API}/instructor/sessions/{sid}", params={"student_id": SARA})
        assert restored.status_code == 200
        tutor = restored.json()["tutor"]
        assert tutor["pending_question"]["question_id"] == pending["question_id"]
        assert answer(laptop, sid)["tutor"]["assessment"]["verdict"] == "correct"


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("get", "/instructor/sessions/{sid}/review?student_id=" + ALI, None),
        ("get", "/instructor/sessions/{sid}?student_id=" + ALI, None),
        ("put", "/instructor/sessions/{sid}/my-notes", {"student_id": ALI, "text": "mine now"}),
    ],
)
def test_another_students_lesson_is_not_found(
    client: TestClient, method: str, path: str, body: Any
) -> None:
    sid = start(client, CELL)
    r = getattr(client, method)(API + path.format(sid=sid), **({"json": body} if body else {}))
    assert r.status_code == 404, r.text
    missing = getattr(client, method)(
        API + path.format(sid="ses_0000000000000000"), **({"json": body} if body else {})
    )
    # Exactly like a session that doesn't exist, so ids can't be probed.
    assert missing.status_code == 404
    assert r.json()["error"]["code"] == missing.json()["error"]["code"] == "not_found"
    assert review(client, sid)["my_notes"] == "", "nothing was written"


def test_bad_requests_are_refused(client: TestClient) -> None:
    sid = start(client, CELL)
    long = client.put(
        f"{API}/instructor/sessions/{sid}/my-notes", json={"student_id": SARA, "text": "x" * 5001}
    )
    assert long.status_code == 422
    assert client.get(f"{API}/instructor/sessions/{sid}/review").status_code == 422  # who?
    assert client.get(f"{API}/instructor/students/stu_nobody_here/lessons").status_code == 404

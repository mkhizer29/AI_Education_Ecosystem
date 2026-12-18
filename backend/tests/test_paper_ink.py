"""E02 — annotation layer on paper pages: save/reload marks, conflicts, validation, snapshots.

Normal path: a student draws on page 2, reloads and gets the same marks, then submits a snapshot
with a PNG. Failure paths: stale saves, marks off the paper, malformed marks, bad images, other
students, unpublished papers.
"""

import base64

import pytest
from fastapi.testclient import TestClient

from app.db.models import PaperRow

URL = "/api/v1/papers"
STUDENT = "stu_demo_ali"
PAPER = "paper_sle_practice_set_a"
PNG = base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"\x00" * 64).decode()


def mark(mark_id="mk_a1", kind="pen", points=None, **extra) -> dict:
    return {
        "mark_id": mark_id,
        "kind": kind,
        "color": "#0d9488",
        "width": 3,
        "points": [[100, 200], [140, 210], [180, 205]] if points is None else points,
        "created_at": "2026-12-18T09:00:00Z",
        **extra,
    }


@pytest.fixture
def session(client: TestClient) -> dict:
    return client.post(f"{URL}/{PAPER}/sessions", json={"student_id": STUDENT}).json()


def save(client, session, page=2, marks=None, version=None, student_id=STUDENT, height=1414):
    return client.put(
        f"{URL}/sessions/{session['session_id']}/ink/{page}",
        json={
            "student_id": student_id,
            "version": version,
            "page_height": height,
            "marks": marks if marks is not None else [mark()],
        },
    )


def snapshot(client, session, **body):
    return client.post(
        f"{URL}/sessions/{session['session_id']}/snapshots",
        json={"student_id": STUDENT, "page": 2, **body},
    )


def test_marks_are_saved_and_come_back_after_reload(client: TestClient, session) -> None:
    marks = [
        mark("mk_hl", "highlighter", color="#facc15", width=22),
        mark("mk_pen"),
        mark("mk_ul", "underline", points=[[100, 300], [400, 300]]),
        mark("mk_note", "text", points=[[600, 320]], text="x = 3?"),
    ]
    first = save(client, session, marks=marks)
    assert first.status_code == 200, first.text
    assert first.json()["version"] == 1

    ink = client.get(
        f"{URL}/sessions/{session['session_id']}/ink", params={"student_id": STUDENT}
    ).json()
    assert [p["page"] for p in ink["pages"]] == [2]
    page = ink["pages"][0]
    assert [m["mark_id"] for m in page["marks"]] == ["mk_hl", "mk_pen", "mk_ul", "mk_note"]
    assert page["marks"][3]["text"] == "x = 3?"
    assert page["page_height"] == 1414


def test_later_save_replaces_the_page_and_bumps_the_version(client, session) -> None:
    save(client, session, marks=[mark("mk_1"), mark("mk_2")])
    second = save(client, session, marks=[mark("mk_2")], version=1)  # mk_1 erased
    assert second.status_code == 200
    assert second.json()["version"] == 2
    assert [m["mark_id"] for m in second.json()["marks"]] == ["mk_2"]


def test_stale_page_save_is_rejected(client, session) -> None:
    save(client, session)
    assert save(client, session, version=1).status_code == 200
    stale = save(client, session, version=1)
    assert stale.status_code == 409
    assert stale.json()["error"]["details"] == {"reason": "stale_version", "current_version": 2}
    # A "first save" when the page already exists is also stale.
    assert save(client, session, version=None).status_code == 409


@pytest.mark.parametrize(
    "bad",
    [
        mark(kind="text"),  # text mark without text
        mark(text="note"),  # pen mark with text
        mark(kind="underline"),  # underline needs exactly two points
        mark(color="red"),
        mark(points=[]),
        mark(points=[[10, 99999]]),
        mark(mark_id="stroke-1"),
    ],
)
def test_malformed_marks_are_validation_errors(client, session, bad) -> None:
    assert save(client, session, marks=[bad]).status_code == 422


def test_duplicate_mark_ids_and_pages_off_the_paper_are_rejected(client, session) -> None:
    assert save(client, session, marks=[mark("mk_1"), mark("mk_1")]).status_code == 422
    assert save(client, session, page=4).status_code == 422


def test_other_students_cannot_read_or_write_marks(client, session) -> None:
    assert save(client, session, student_id="stu_demo_sara").status_code == 404
    other = client.get(
        f"{URL}/sessions/{session['session_id']}/ink", params={"student_id": "stu_demo_sara"}
    )
    assert other.status_code == 404


def test_marks_stop_saving_when_the_paper_is_withdrawn(client, session, settings) -> None:
    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session

    engine = create_engine(settings.database_url)
    with Session(engine) as db:
        db.get(PaperRow, PAPER).status = "withdrawn"
        db.commit()
    engine.dispose()
    response = save(client, session)
    assert response.status_code == 403
    assert response.json()["error"]["details"]["reason"] == "paper_not_permitted"


def test_snapshot_freezes_the_page_and_keeps_the_image(client, session) -> None:
    save(client, session, marks=[mark("mk_1")])
    question = client.get(f"{URL}/{PAPER}").json()["questions"][1]["paper_question_id"]
    created = snapshot(
        client, session, paper_question_id=question, image_png_base64=f"data:image/png;base64,{PNG}"
    )
    assert created.status_code == 201, created.text
    snap = created.json()
    assert snap["status"] == "submitted" and snap["has_image"] is True
    assert snap["paper_question_id"] == question
    assert [m["mark_id"] for m in snap["marks"]] == ["mk_1"]

    save(client, session, marks=[mark("mk_2")], version=1)  # later edits don't change it
    listed = client.get(
        f"{URL}/sessions/{session['session_id']}/snapshots", params={"student_id": STUDENT}
    ).json()["snapshots"]
    assert [m["mark_id"] for m in listed[0]["marks"]] == ["mk_1"]

    image = client.get(
        f"{URL}/snapshots/{snap['snapshot_id']}/image", params={"student_id": STUDENT}
    )
    assert image.status_code == 200
    assert image.headers["content-type"] == "image/png"
    assert image.content.startswith(b"\x89PNG")
    other = client.get(
        f"{URL}/snapshots/{snap['snapshot_id']}/image", params={"student_id": "stu_demo_sara"}
    )
    assert other.status_code == 404


def test_snapshot_without_image_is_allowed(client, session) -> None:
    save(client, session)
    response = snapshot(client, session)
    assert response.status_code == 201
    assert response.json()["has_image"] is False


def test_snapshot_of_an_empty_page_is_a_conflict(client, session) -> None:
    response = snapshot(client, session, page=3)
    assert response.status_code == 409
    assert response.json()["error"]["details"]["reason"] == "no_marks"


@pytest.mark.parametrize(
    "image",
    ["not base64!!", base64.b64encode(b"GIF89a....").decode()],
)
def test_snapshot_rejects_bad_images(client, session, image) -> None:
    save(client, session)
    response = snapshot(client, session, image_png_base64=image)
    assert response.status_code == 422


def test_snapshot_rejects_a_question_from_another_paper(client, session) -> None:
    save(client, session)
    other_paper_q = client.get(f"{URL}/paper_sle_exam_style_b").json()["questions"][0]
    response = snapshot(client, session, paper_question_id=other_paper_q["paper_question_id"])
    assert response.status_code == 422

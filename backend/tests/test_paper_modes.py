"""E05 — guided practice versus timed exam modes.

Normal paths: an exam starts with a deadline from the paper's duration, records answers with
timestamps, resumes, and is submitted by the student; guided practice keeps checks and staged
hints and its settings can turn them off; each mode resumes its own unfinished attempt and a
submitted attempt starts the next one. Exception paths: no checks, snapshots or hints during an
exam; an exam past its deadline is submitted by the server and refuses saves; a paper with no
time limit can't be taken as an exam; settings can't be changed on an exam.
"""

from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.db.base import utcnow
from app.db.models import PaperRow, PaperSessionRow

URL = "/api/v1/papers"
STUDENT = "stu_demo_ali"
PAPER = "paper_sle_practice_set_a"  # 20 minutes
Q1 = "pq_sle_practice_set_a_01"


def start(client, mode="guided", **extra):
    return client.post(
        f"{URL}/{PAPER}/sessions", json={"student_id": STUDENT, "mode": mode, **extra}
    )


def save(client, session, text="3x = 9", version=None):
    return client.put(
        f"{URL}/sessions/{session['session_id']}",
        json={
            "student_id": STUDENT,
            "version": version or session["version"],
            "current_page": 2,
            "zoom": 100,
            "answers": [{"paper_question_id": Q1, "text": text}],
        },
    )


def analyse(client, session):
    return client.post(
        f"{URL}/sessions/{session['session_id']}/analyses",
        json={"student_id": STUDENT, "paper_question_id": Q1, "source": "typed"},
    )


def submit(client, session):
    return client.post(
        f"{URL}/sessions/{session['session_id']}/submit", json={"student_id": STUDENT}
    )


def reason(response) -> str:
    return response.json()["error"]["details"]["reason"]


def move_deadline(settings, session_id: str, seconds_ago: int) -> None:
    engine = create_engine(settings.database_url)
    with Session(engine) as db:
        row = db.get(PaperSessionRow, session_id)
        row.deadline_at = utcnow() - timedelta(seconds=seconds_ago)
        db.commit()
    engine.dispose()


def test_exam_starts_timed_records_answers_and_resumes(client: TestClient) -> None:
    created = start(client, "exam")
    assert created.status_code == 201, created.text
    exam = created.json()
    assert (exam["mode"], exam["attempt"], exam["status"]) == ("exam", 1, "in_progress")
    assert exam["settings"] == {"hints_allowed": False, "instant_feedback": False}
    assert exam["deadline_at"] is not None
    assert 20 * 60 - 5 <= exam["time_remaining_seconds"] <= 20 * 60

    saved = save(client, exam)
    assert saved.status_code == 200
    answer = saved.json()["answers"][0]
    assert answer["text"] == "3x = 9" and answer["updated_at"]

    resumed = start(client, "exam")
    assert resumed.status_code == 200
    assert resumed.json()["session_id"] == exam["session_id"]
    assert resumed.json()["answers"][0]["text"] == "3x = 9"
    assert resumed.json()["deadline_at"] == exam["deadline_at"]  # the clock doesn't restart


def test_exam_exposes_no_checks_snapshots_or_hints(client) -> None:
    exam = start(client, "exam").json()
    exam = save(client, exam, "3x + 2y = 9").json()

    blocked = analyse(client, exam)
    assert blocked.status_code == 409 and reason(blocked) == "feedback_after_submit"
    client.put(
        f"{URL}/sessions/{exam['session_id']}/ink/2",
        json={
            "student_id": STUDENT,
            "version": None,
            "page_height": 1414,
            "marks": [
                {
                    "mark_id": "mk_1",
                    "kind": "text",
                    "color": "#111827",
                    "width": 3,
                    "points": [[100, 300]],
                    "text": "3x = 9",
                    "created_at": "2026-12-18T09:00:00Z",
                }
            ],
        },
    )
    snapshot = client.post(
        f"{URL}/sessions/{exam['session_id']}/snapshots",
        json={"student_id": STUDENT, "page": 2},
    )
    assert snapshot.status_code == 409 and reason(snapshot) == "feedback_after_submit"
    settings = client.put(
        f"{URL}/sessions/{exam['session_id']}/settings",
        json={"student_id": STUDENT, "settings": {"hints_allowed": True, "instant_feedback": True}},
    )
    assert settings.status_code == 409 and reason(settings) == "exam_mode"


def test_submitted_exam_opens_review_but_stays_hint_free(client) -> None:
    exam = start(client, "exam").json()
    exam = save(client, exam, "3x + 2y = 9").json()
    done = submit(client, exam)
    assert done.status_code == 200
    result = done.json()
    assert (result["status"], result["submit_reason"]) == ("submitted", "student")
    assert result["submitted_at"] and result["time_remaining_seconds"] is None
    assert submit(client, exam).json()["submitted_at"] == result["submitted_at"]  # idempotent

    late = save(client, result)
    assert late.status_code == 409 and reason(late) == "submitted"

    review = analyse(client, exam)
    assert review.status_code == 201
    assert review.json()["first_divergence"] == 0
    assert review.json()["hint"] is None  # no checkpoint hint in an exam, even in review
    hint = client.post(
        f"{URL}/sessions/{exam['session_id']}/hints",
        json={"student_id": STUDENT, "analysis_id": review.json()["analysis_id"]},
    )
    assert hint.status_code == 409 and reason(hint) == "hints_off"

    reopened = start(client, "exam")  # reopening shows the submitted attempt for review
    assert reopened.status_code == 200
    assert reopened.json()["session_id"] == exam["session_id"]
    assert reopened.json()["status"] == "submitted"

    second = start(client, "exam", new_attempt=True)
    assert second.status_code == 201
    assert second.json()["attempt"] == 2 and second.json()["answers"] == []


def test_time_up_submits_the_exam_and_refuses_saves(client, settings) -> None:
    exam = start(client, "exam").json()
    exam = save(client, exam).json()

    move_deadline(settings, exam["session_id"], seconds_ago=10)  # inside the grace period
    assert save(client, exam, "3x = 9\nx = 3").status_code == 200

    move_deadline(settings, exam["session_id"], seconds_ago=120)
    # (the page's own submit when its clock reaches 0 is also recorded as time up:
    # see test_submit_at_the_deadline_counts_as_time_up)
    current = client.get(
        f"{URL}/sessions/{exam['session_id']}", params={"student_id": STUDENT}
    ).json()
    assert (current["status"], current["submit_reason"]) == ("submitted", "time_up")
    assert current["answers"][0]["text"] == "3x = 9\nx = 3"
    refused = save(client, current, "x = 3, y = 1")
    assert refused.status_code == 409
    assert refused.json()["error"]["details"] == {"reason": "submitted", "submit_reason": "time_up"}
    assert "Time is up" in refused.json()["error"]["message"]


def test_guided_mode_keeps_staged_hints_and_its_own_attempt(client) -> None:
    exam = start(client, "exam").json()
    guided = start(client).json()
    assert guided["session_id"] != exam["session_id"]
    assert guided["mode"] == "guided" and guided["deadline_at"] is None
    assert guided["settings"] == {"hints_allowed": True, "instant_feedback": True}

    guided = save(client, guided, "3x + 2y = 9").json()
    checked = analyse(client, guided).json()
    assert checked["hint"]["level"] == 1
    staged = client.post(
        f"{URL}/sessions/{guided['session_id']}/hints",
        json={"student_id": STUDENT, "analysis_id": checked["analysis_id"]},
    )
    assert staged.json()["level"] == 2

    listed = client.get(f"{URL}", params={"student_id": STUDENT}).json()["papers"]
    progress = next(p["progress"] for p in listed if p["paper_id"] == PAPER)
    assert progress["session_id"] == guided["session_id"] and progress["mode"] == "guided"


def test_guided_settings_turn_hints_and_feedback_off(client) -> None:
    guided = start(client, settings={"hints_allowed": False, "instant_feedback": True}).json()
    assert guided["settings"]["hints_allowed"] is False
    guided = save(client, guided, "3x + 2y = 9").json()
    checked = analyse(client, guided).json()
    assert checked["status"] == "analysed" and checked["hint"] is None

    changed = client.put(
        f"{URL}/sessions/{guided['session_id']}/settings",
        json={
            "student_id": STUDENT,
            "settings": {"hints_allowed": True, "instant_feedback": False},
        },
    )
    assert changed.status_code == 200
    blocked = analyse(client, guided)
    assert blocked.status_code == 409 and reason(blocked) == "feedback_after_submit"
    assert "after you submit." in blocked.json()["error"]["message"]


def test_paper_without_a_time_limit_cannot_be_an_exam(client, settings) -> None:
    engine = create_engine(settings.database_url)
    with Session(engine) as db:
        db.get(PaperRow, PAPER).duration_minutes = None
        db.commit()
    engine.dispose()
    response = start(client, "exam")
    assert response.status_code == 409 and reason(response) == "no_time_limit"


@pytest.mark.parametrize("body", [{"mode": "timed"}, {"settings": {"hints": True}}])
def test_bad_start_requests_are_validation_errors(client, body) -> None:
    response = client.post(f"{URL}/{PAPER}/sessions", json={"student_id": STUDENT, **body})
    assert response.status_code == 422


def test_submit_at_the_deadline_counts_as_time_up(client, settings) -> None:
    exam = start(client, "exam").json()
    move_deadline(settings, exam["session_id"], seconds_ago=1)
    done = submit(client, exam).json()
    assert (done["status"], done["submit_reason"]) == ("submitted", "time_up")
    assert done["submitted_at"] == done["deadline_at"]

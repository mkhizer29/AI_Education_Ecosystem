"""E04 — progressive contextual hints on past-paper working.

Normal paths: a wrong step gets a gentle checkpoint hint tied to the analysis and the step;
asking again climbs gentle → conceptual → guided; an alternative explanation keeps the level;
unfinished-but-correct working gets next-step help only when asked. Exception paths: correct
progress gets no hint, muted/snoozed hints stay quiet, the ladder stops at the guided level,
nothing ever states an unknown the student hasn't found, other students and sessions are kept
out.
"""

import re

import pytest
from fastapi.testclient import TestClient

URL = "/api/v1/papers"
STUDENT = "stu_demo_ali"
PAPER = "paper_sle_practice_set_a"
Q1 = "pq_sle_practice_set_a_01"  # 2x + y = 7, x - y = 2 → x = 3, y = 1


@pytest.fixture
def session(client: TestClient) -> dict:
    return client.post(f"{URL}/{PAPER}/sessions", json={"student_id": STUDENT}).json()


def check(client, session, text) -> dict:
    current = client.get(
        f"{URL}/sessions/{session['session_id']}", params={"student_id": STUDENT}
    ).json()
    saved = client.put(
        f"{URL}/sessions/{session['session_id']}",
        json={
            "student_id": STUDENT,
            "version": current["version"],
            "current_page": 2,
            "zoom": 100,
            "answers": [{"paper_question_id": Q1, "text": text}],
        },
    )
    assert saved.status_code == 200, saved.text
    response = client.post(
        f"{URL}/sessions/{session['session_id']}/analyses",
        json={"student_id": STUDENT, "paper_question_id": Q1, "source": "typed"},
    )
    assert response.status_code == 201, response.text
    return response.json()


def hint(client, session, analysis_id, alternative=False, student_id=STUDENT):
    return client.post(
        f"{URL}/sessions/{session['session_id']}/hints",
        json={"student_id": student_id, "analysis_id": analysis_id, "alternative": alternative},
    )


def prefs(client, session, **body):
    return client.put(
        f"{URL}/sessions/{session['session_id']}/hint-preferences",
        json={"student_id": STUDENT, **body},
    )


def reveals(text: str, unknowns=(("x", "3"), ("y", "1"))) -> bool:
    return any(re.search(rf"\b{v}\s*=\s*{n}\b", text) for v, n in unknowns)


def test_wrong_step_gets_a_gentle_checkpoint_hint_tied_to_the_step(client, session) -> None:
    analysis = check(client, session, "3x = 9\n3x + 2y = 9")
    offered = analysis["hint"]
    assert offered is not None
    assert offered["analysis_id"] == analysis["analysis_id"]
    assert offered["step_index"] == 1
    assert offered["level"] == 1 and offered["style"] == "gentle"
    assert offered["trigger"] == "checkpoint"
    assert offered["text"].startswith("Line 2: Have another look at this step.")
    assert offered["misconception_id"] == "misc_sle_sign_error_negative_term"
    assert offered["reveals_answer"] is False

    listed = client.get(
        f"{URL}/sessions/{session['session_id']}/hints",
        params={"student_id": STUDENT, "paper_question_id": Q1},
    ).json()["hints"]
    assert [h["hint_id"] for h in listed] == [offered["hint_id"]]


def test_correct_progress_is_not_interrupted(client, session) -> None:
    assert check(client, session, "3x = 9\nx = 3")["hint"] is None
    assert check(client, session, "3x = 9\nx = 3\n3 - y = 2\ny = 1")["hint"] is None
    listed = client.get(
        f"{URL}/sessions/{session['session_id']}/hints", params={"student_id": STUDENT}
    ).json()["hints"]
    assert listed == []


def test_hints_climb_gentle_conceptual_guided_and_stop(client, session) -> None:
    analysis = check(client, session, "3x + 2y = 9")
    second = hint(client, session, analysis["analysis_id"]).json()
    assert (second["level"], second["style"], second["trigger"]) == (2, "conceptual", "requested")
    assert "Added -y as if it were +y" in second["text"]  # the known mistake, as a question
    third = hint(client, session, analysis["analysis_id"]).json()
    assert (third["level"], third["style"]) == (3, "guided")
    assert third["step_index"] == 0

    done = hint(client, session, analysis["analysis_id"])
    assert done.status_code == 409
    assert done.json()["error"]["details"]["reason"] == "max_level"

    other_way = hint(client, session, analysis["analysis_id"], alternative=True).json()
    assert (other_way["level"], other_way["alternative"]) == (3, True)
    assert other_way["text"] != third["text"]

    texts = [analysis["hint"]["text"], second["text"], third["text"], other_way["text"]]
    assert not any(reveals(t) for t in texts)


def test_next_step_help_when_on_track_but_unfinished(client, session) -> None:
    analysis = check(client, session, "3x = 9")
    assert analysis["hint"] is None
    texts = []
    for level in (1, 2, 3):
        given = hint(client, session, analysis["analysis_id"]).json()
        assert given["level"] == level and given["step_index"] is None
        texts.append(given["text"])
    assert texts[2] == "Next step: Divide both sides by 3."
    assert not any(reveals(t) for t in texts)


def test_muted_hints_stay_quiet_until_asked(client, session) -> None:
    muted = prefs(client, session, muted=True)
    assert muted.status_code == 200 and muted.json()["muted"] is True
    analysis = check(client, session, "3x + 2y = 9")
    assert analysis["hint"] is None

    early = hint(client, session, analysis["analysis_id"], alternative=True)
    assert early.json()["error"]["details"]["reason"] == "no_hint_yet"
    asked = hint(client, session, analysis["analysis_id"]).json()
    assert asked["level"] == 1 and asked["trigger"] == "requested"

    prefs(client, session, muted=False)
    assert check(client, session, "3x + 2y = 9")["hint"] is not None


def test_snooze_pauses_checkpoint_hints_and_can_be_ended(client, session) -> None:
    snoozed = prefs(client, session, snooze_minutes=30).json()
    assert snoozed["snoozed_until"] is not None and snoozed["muted"] is False
    assert check(client, session, "3x + 2y = 9")["hint"] is None
    current = client.get(
        f"{URL}/sessions/{session['session_id']}/hint-preferences",
        params={"student_id": STUDENT},
    ).json()
    assert current["snoozed_until"] == snoozed["snoozed_until"]

    assert prefs(client, session, snooze_minutes=0).json()["snoozed_until"] is None
    assert check(client, session, "3x + 2y = 9")["hint"] is not None


def test_hints_need_checked_working(client, session) -> None:
    empty = check(client, session, "")
    assert empty["status"] == "empty"
    response = hint(client, session, empty["analysis_id"])
    assert response.status_code == 409
    assert response.json()["error"]["details"]["reason"] == "not_analysed"


def test_other_students_and_sessions_are_kept_out(client, session) -> None:
    analysis = check(client, session, "3x + 2y = 9")
    assert (
        hint(client, session, analysis["analysis_id"], student_id="stu_demo_sara").status_code
        == 404
    )
    other = client.post(f"{URL}/{PAPER}/sessions", json={"student_id": "stu_demo_sara"}).json()
    stolen = client.post(
        f"{URL}/sessions/{other['session_id']}/hints",
        json={"student_id": "stu_demo_sara", "analysis_id": analysis["analysis_id"]},
    )
    assert stolen.status_code == 404
    assert prefs(client, session, student_id="stu_demo_sara", muted=True).status_code == 404


@pytest.mark.parametrize("body", [{"snooze_minutes": 500}, {"snooze_minutes": -1}])
def test_bad_preferences_are_validation_errors(client, session, body) -> None:
    assert prefs(client, session, **body).status_code == 422

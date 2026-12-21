"""E07 — teacher-linked paper assignments and remediation.

Normal case: a teacher assigns two questions of Exam-style Set B in guided mode; the assignment
appears for the student, opens a linked attempt limited to that segment, and moves from
assigned to in_progress to submitted. The teacher's review shows the answers, the step checks,
the hints the student saw, the segment's marks and the weakness, and sets targeted revision as
a P15 practice assignment the student can open.

Exception cases: another teacher's class, a student outside the class, a draft paper, a
question that isn't on the paper, an exam with a segment, a stranger opening the assignment,
and revision before the paper is submitted.
"""

from fastapi.testclient import TestClient

from app.db.models import ClassRow, UserRow

URL = "/api/v1/paper-assignments"
PAPERS = "/api/v1/papers"
TEACHER, CLASS = "tch_demo_khan", "cls_demo_grade10"
ALI, SARA = "stu_demo_ali", "stu_demo_sara"
PAPER = "paper_sle_exam_style_b"  # Q1 q_sle_002 (3), Q2 q_sle_003 (4), Q3 q_sle_001 (3)
Q1, Q2, Q3 = (f"pq_sle_exam_style_b_0{n}" for n in (1, 2, 3))


def reason(response) -> str:
    return response.json()["error"]["details"]["reason"]


def assign(client: TestClient, **extra):
    body = {
        "teacher_id": TEACHER,
        "class_id": CLASS,
        "student_ids": [ALI, SARA],
        "paper_id": PAPER,
        "paper_question_ids": [Q1, Q3],
        "mode": "guided",
        "settings": {"hints_allowed": True, "instant_feedback": True},
        "note": "Elimination practice before Friday.",
    }
    body.update(extra)
    return client.post(URL, json=body)


def open_attempt(client, assignment_id, student=ALI):
    return client.post(
        f"{PAPERS}/{PAPER}/sessions", json={"student_id": student, "assignment_id": assignment_id}
    )


def save(client, session, answers):
    response = client.put(
        f"{PAPERS}/sessions/{session['session_id']}",
        json={
            "student_id": session["student_id"],
            "version": session["version"],
            "current_page": 1,
            "zoom": 100,
            "answers": [{"paper_question_id": k, "text": v} for k, v in answers.items()],
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_assignment_flows_from_teacher_to_student_and_back(client) -> None:
    created = assign(client)
    assert created.status_code == 201, created.text
    rows = created.json()["assignments"]
    assert [r["student_id"] for r in rows] == [ALI, SARA]
    mine = rows[0]
    assert mine["question_numbers"] == ["1", "3"] and mine["whole_paper"] is False
    assert (mine["status"], mine["session_id"], mine["mode"]) == ("assigned", None, "guided")

    # It appears in the student's workspace list (not in Sara's view of Ali's).
    listed = client.get(URL, params={"student_id": ALI}).json()["assignments"]
    assert [a["assignment_id"] for a in listed] == [mine["assignment_id"]]
    assert (
        client.get(f"{URL}/{mine['assignment_id']}", params={"student_id": SARA}).status_code == 404
    )

    # Opening it starts a linked attempt limited to the segment.
    opened = open_attempt(client, mine["assignment_id"])
    assert opened.status_code == 201, opened.text
    session = opened.json()
    assert session["assignment_id"] == mine["assignment_id"]
    assert session["assigned_question_ids"] == [Q1, Q3]
    locked = client.put(
        f"{PAPERS}/sessions/{session['session_id']}/settings",
        json={"student_id": ALI, "settings": {"hints_allowed": False, "instant_feedback": True}},
    )
    assert locked.status_code == 409 and reason(locked) == "assigned"
    again = open_attempt(client, mine["assignment_id"])
    assert again.status_code == 200 and again.json()["session_id"] == session["session_id"]
    assert client.get(URL, params={"student_id": ALI}).json()["assignments"][0]["status"] == (
        "in_progress"
    )

    # Q1 goes wrong (a known mistake), a hint is shown; Q3 is right.
    session = save(client, session, {Q1: "2x = 20\nx = 10", Q3: "3x = 9\nx = 3\n3 - y = 2\ny = 1"})
    check = client.post(
        f"{PAPERS}/sessions/{session['session_id']}/analyses",
        json={"student_id": ALI, "paper_question_id": Q1, "source": "typed"},
    ).json()
    assert check["hint"] is not None
    client.post(f"{PAPERS}/sessions/{session['session_id']}/submit", json={"student_id": ALI})

    report = client.get(f"{URL}/{mine['assignment_id']}/review", params={"teacher_id": TEACHER})
    assert report.status_code == 200, report.text
    review = report.json()
    assert review["assignment"]["status"] == "submitted"
    assert review["assignment"]["score"] == {"awarded": 3, "marked": 6, "needs_review": 0}
    q1, q3 = review["questions"]
    assert (q1["question_number"], q3["question_number"]) == ("1", "3")
    assert q1["answer"].startswith("2x = 20")
    assert q1["analysis"]["steps"][0]["verdict"] == "incorrect"
    assert len(q1["hints"]) == 1
    assert q1["marking"]["awarded"] == 0 and q3["marking"]["awarded"] == 3
    assert review["lost_marks_question_numbers"] == ["1"]
    weakness = review["weaknesses"][0]
    assert weakness["misconception_id"] == "misc_sle_inconsistent_operation"
    assert weakness["question_numbers"] == ["1"]
    assert review["topic_id"] == "topic_simultaneous_linear_equations"
    assert review["suggested_question_ids"][0] == "q_sle_002"  # exercises the weakness

    # Targeted revision: a P15 practice assignment the student can see.
    revision = client.post(
        f"{URL}/{mine['assignment_id']}/remediation", json={"teacher_id": TEACHER}
    )
    assert revision.status_code == 201, revision.text
    set_ = revision.json()
    assert set_["student_id"] == ALI and set_["target"]["type"] == "practice"
    assert set_["focus_misconception_id"] == "misc_sle_inconsistent_operation"
    assert set_["target"]["question_ids"][0] == "q_sle_002"
    student_revision = client.get("/api/v1/assignments", params={"student_id": ALI}).json()
    assert [a["assignment_id"] for a in student_revision["assignments"]] == [set_["assignment_id"]]
    assert client.get(
        f"{URL}/{mine['assignment_id']}/review", params={"teacher_id": TEACHER}
    ).json()["remediation_assignment_ids"] == [set_["assignment_id"]]


def test_assigning_is_limited_to_your_class_and_published_papers(client) -> None:
    with client.app.state.session_factory() as db:
        db.add(UserRow(id="tch_other", role="teacher", display_name="Other"))
        db.flush()
        db.add(ClassRow(id="cls_other", teacher_id="tch_other", name="Other class"))
        db.commit()
    other = assign(client, teacher_id="tch_other")
    assert other.status_code == 403
    outsider = assign(client, class_id="cls_other", teacher_id="tch_other")
    assert outsider.status_code == 400
    assert outsider.json()["error"]["details"]["student_ids"] == [ALI, SARA]
    assert assign(client, paper_id="paper_board_past_paper_pending").status_code == 403
    wrong_question = assign(client, paper_question_ids=["pq_sle_practice_set_a_01"])
    assert wrong_question.status_code == 400
    assert assign(client, mode="exam").status_code == 400  # an exam is the whole paper
    exam = assign(client, mode="exam", paper_question_ids=[])
    assert exam.status_code == 201
    assert exam.json()["assignments"][0]["settings"] == {
        "hints_allowed": False,
        "instant_feedback": False,
    }
    assert client.get(URL).status_code == 400


def test_opening_and_reviewing_are_private(client) -> None:
    mine = assign(client, student_ids=[ALI]).json()["assignments"][0]
    assert open_attempt(client, mine["assignment_id"], student=SARA).status_code == 404
    wrong_paper = client.post(
        f"{PAPERS}/paper_sle_practice_set_a/sessions",
        json={"student_id": ALI, "assignment_id": mine["assignment_id"]},
    )
    assert wrong_paper.status_code == 400
    review = client.get(f"{URL}/{mine['assignment_id']}/review", params={"teacher_id": "tch_x"})
    assert review.status_code == 404
    early = client.post(f"{URL}/{mine['assignment_id']}/remediation", json={"teacher_id": TEACHER})
    assert early.status_code == 409 and reason(early) == "not_submitted"
    unopened = client.get(
        f"{URL}/{mine['assignment_id']}/review", params={"teacher_id": TEACHER}
    ).json()
    assert unopened["assignment"]["status"] == "assigned"
    assert [q["answer"] for q in unopened["questions"]] == ["", ""]


def test_an_open_practice_attempt_becomes_the_assigned_one(client) -> None:
    practice = client.post(f"{PAPERS}/{PAPER}/sessions", json={"student_id": ALI}).json()
    first, second = (
        assign(client, student_ids=[ALI]).json()["assignments"][0],
        assign(client, student_ids=[ALI]).json()["assignments"][0],
    )
    opened = open_attempt(client, first["assignment_id"]).json()
    assert opened["session_id"] == practice["session_id"]
    assert opened["assignment_id"] == first["assignment_id"]
    blocked = open_attempt(client, second["assignment_id"])
    assert blocked.status_code == 409 and reason(blocked) == "other_attempt_open"

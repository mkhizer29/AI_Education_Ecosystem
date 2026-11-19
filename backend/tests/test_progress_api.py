"""Learning intelligence API (P15): history, evidence, class insights and assignments."""

import pytest
from fastapi.testclient import TestClient

from app.contracts.learning import (
    ClassRoster,
    ClassTopicInsights,
    RevisionAssignmentList,
    StudentAttemptHistory,
    StudentTopicEvidence,
)

API = "/api/v1"
TOPIC = "topic_simultaneous_linear_equations"
CLASS = "cls_demo_grade10"
TEACHER = "tch_demo_khan"
SIGN_ERROR = "misc_sle_sign_error_negative_term"


def attempt(client: TestClient, student: str, question: str = "q_sle_001", **extra) -> str:
    response = client.post(
        f"{API}/practice/attempts", json={"student_id": student, "question_id": question, **extra}
    )
    assert response.status_code == 201, response.text
    return response.json()["attempt_id"]


def submit(client: TestClient, attempt_id: str, index: int, expression: str) -> dict:
    response = client.post(
        f"{API}/practice/attempts/{attempt_id}/steps",
        json={"step_index": index, "expression": expression},
    )
    assert response.status_code == 200, response.text
    return response.json()


def assign(client: TestClient, **overrides):
    body = {
        "teacher_id": TEACHER,
        "class_id": CLASS,
        "student_ids": ["stu_demo_ali"],
        "topic_id": TOPIC,
        "target": {"type": "practice", "question_ids": ["q_sle_001"]},
        "focus_misconception_id": SIGN_ERROR,
        "note": "Revise elimination signs.",
    }
    body.update(overrides)
    return client.post(f"{API}/assignments", json=body)


# --- History and evidence ---------------------------------------------------------------------
def test_empty_history_and_evidence(client: TestClient) -> None:
    history = client.get(f"{API}/students/stu_demo_ali/attempts").json()
    assert StudentAttemptHistory.model_validate(history).attempts == []
    evidence = StudentTopicEvidence.model_validate(
        client.get(f"{API}/students/stu_demo_ali/topics/{TOPIC}/evidence").json()
    )
    assert (evidence.attempts_count, evidence.misconceptions, evidence.mastery) == (0, [], None)


def test_history_summarises_attempts(client: TestClient) -> None:
    first = attempt(client, "stu_demo_ali")
    submit(client, first, 0, "3x + 2y = 9")
    submit(client, first, 0, "3x = 9")
    client.post(f"{API}/practice/attempts/{first}/hints", json={})
    client.post(f"{API}/practice/attempts/{first}/hints", json={})
    second = attempt(client, "stu_demo_ali", "q_sle_002")
    attempt(client, "stu_demo_sara")  # another student: not included

    history = client.get(f"{API}/students/stu_demo_ali/attempts").json()
    by_id = {a["attempt_id"]: a for a in history["attempts"]}
    assert set(by_id) == {first, second}
    summary = by_id[first]
    assert summary["steps_submitted"] == 2
    assert summary["incorrect_steps"] == 1
    assert (summary["hints_used"], summary["max_hint_level_used"]) == (2, 2)
    assert summary["misconception_ids"] == [SIGN_ERROR]
    assert by_id[second]["max_hint_level_used"] == 0

    filtered = client.get(f"{API}/students/stu_demo_ali/attempts?topic_id={TOPIC}").json()
    assert filtered["topic_id"] == TOPIC and len(filtered["attempts"]) == 2


@pytest.mark.parametrize(
    "path",
    [
        "/students/stu_nobody/attempts",
        "/students/stu_demo_ali/attempts?topic_id=topic_missing",
        f"/students/stu_nobody/topics/{TOPIC}/evidence",
        "/students/stu_demo_ali/topics/topic_missing/evidence",
        "/classes/cls_missing",
        f"/classes/cls_missing/topics/{TOPIC}/insights",
        f"/classes/{CLASS}/topics/topic_missing/insights",
    ],
)
def test_unknown_ids_are_404(client: TestClient, path: str) -> None:
    response = client.get(f"{API}{path}")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"


def test_evidence_groups_mistakes_with_examples(client: TestClient) -> None:
    for _ in range(2):
        attempt_id = attempt(client, "stu_demo_ali")
        submit(client, attempt_id, 0, "3x + 2y = 9")
        submit(client, attempt_id, 0, "x = 3")
    q3 = attempt(client, "stu_demo_ali", "q_sle_003")
    submit(client, q3, 0, "9x - 3y = 3")

    evidence = client.get(f"{API}/students/stu_demo_ali/topics/{TOPIC}/evidence").json()
    StudentTopicEvidence.model_validate(evidence)
    assert evidence["attempts_count"] == 3
    assert (evidence["correct_steps"], evidence["incorrect_steps"]) == (2, 3)
    top, other = evidence["misconceptions"]
    assert (top["misconception_id"], top["occurrences"]) == (SIGN_ERROR, 2)
    assert top["concept_id"] == "concept_sle_elimination"
    assert top["label"] == "Sign error with a negative term"
    assert [e["expression"] for e in top["examples"]] == ["3x + 2y = 9", "3x + 2y = 9"]
    assert top["last_seen_at"].endswith("Z")
    assert other["misconception_id"] == "misc_sle_partial_scaling"


# --- Classes ----------------------------------------------------------------------------------
def test_class_roster(client: TestClient) -> None:
    roster = ClassRoster.model_validate(client.get(f"{API}/classes/{CLASS}").json())
    assert roster.teacher_id == TEACHER
    assert {s.user_id for s in roster.students} == {
        "stu_demo_ali",
        "stu_demo_sara",
        "stu_demo_hamza",
    }
    assert all(s.role == "student" for s in roster.students)


def test_class_insights(client: TestClient) -> None:
    for student in ("stu_demo_ali", "stu_demo_sara"):
        submit(client, attempt(client, student), 0, "3x + 2y = 9")
    submit(client, attempt(client, "stu_demo_sara", "q_sle_002"), 0, "2x = 20")

    insights = client.get(f"{API}/classes/{CLASS}/topics/{TOPIC}/insights").json()
    ClassTopicInsights.model_validate(insights)
    assert (insights["student_count"], insights["students_with_attempts"]) == (3, 2)
    first, second = insights["misconceptions"]
    assert first["misconception_id"] == SIGN_ERROR
    assert first["affected_student_ids"] == ["stu_demo_ali", "stu_demo_sara"]
    assert first["occurrences"] == 2
    assert first["example"]["expression"] == "3x + 2y = 9"
    assert second["misconception_id"] == "misc_sle_inconsistent_operation"
    assert second["affected_student_ids"] == ["stu_demo_sara"]


def test_class_insights_without_attempts(client: TestClient) -> None:
    insights = client.get(f"{API}/classes/{CLASS}/topics/{TOPIC}/insights").json()
    assert (insights["students_with_attempts"], insights["misconceptions"]) == (0, [])


# --- Assignments ------------------------------------------------------------------------------
def test_create_and_list_assignments(client: TestClient) -> None:
    created = assign(client, student_ids=["stu_demo_ali", "stu_demo_sara", "stu_demo_ali"])
    assert created.status_code == 201, created.text
    rows = RevisionAssignmentList.model_validate(created.json()).assignments
    assert [r.student_id for r in rows] == ["stu_demo_ali", "stu_demo_sara"]  # deduplicated
    assert all(r.status == "assigned" and r.focus_misconception_id == SIGN_ERROR for r in rows)

    for query, expected in (
        ("student_id=stu_demo_ali", 1),
        (f"teacher_id={TEACHER}", 2),
        (f"class_id={CLASS}", 2),
        (f"class_id={CLASS}&student_id=stu_demo_sara", 1),
        ("student_id=stu_demo_hamza", 0),
    ):
        listed = client.get(f"{API}/assignments?{query}").json()["assignments"]
        assert len(listed) == expected, query


def test_list_assignments_requires_a_filter(client: TestClient) -> None:
    response = client.get(f"{API}/assignments")
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "bad_request"


def test_lesson_assignment(client: TestClient) -> None:
    response = assign(
        client, target={"type": "lesson", "lesson_id": "lesson_sle_elimination_intro"}
    )
    assert response.status_code == 201, response.text
    assert response.json()["assignments"][0]["target"]["lesson_id"] == (
        "lesson_sle_elimination_intro"
    )


@pytest.mark.parametrize(
    ("overrides", "status"),
    [
        ({"teacher_id": "tch_nobody"}, 404),
        ({"class_id": "cls_missing"}, 404),
        ({"topic_id": "topic_missing"}, 404),
        ({"focus_misconception_id": "misc_missing"}, 404),
        ({"student_ids": ["stu_nobody"]}, 400),  # not enrolled
        ({"student_ids": []}, 422),
        ({"target": {"type": "practice", "question_ids": []}}, 400),
        ({"target": {"type": "practice", "question_ids": ["q_missing"]}}, 404),
        ({"target": {"type": "lesson"}}, 400),
        ({"target": {"type": "lesson", "lesson_id": "lesson_missing"}}, 404),
        (
            {
                "target": {
                    "type": "lesson",
                    "lesson_id": "lesson_sle_elimination_intro",
                    "question_ids": ["q_sle_001"],
                }
            },
            400,
        ),
        ({"target": {"type": "video"}}, 422),
        ({"note": "x" * 1001}, 422),
    ],
)
def test_create_assignment_validation(client: TestClient, overrides: dict, status: int) -> None:
    response = assign(client, **overrides)
    assert response.status_code == status, response.text


def test_update_assignment_status(client: TestClient) -> None:
    asg = assign(client).json()["assignments"][0]
    url = f"{API}/assignments/{asg['assignment_id']}"
    assert client.patch(url, json={"status": "in_progress"}).json()["status"] == "in_progress"
    assert client.patch(url, json={"status": "in_progress"}).status_code == 200  # idempotent
    assert client.patch(url, json={"status": "completed"}).json()["status"] == "completed"
    backwards = client.patch(url, json={"status": "assigned"})
    assert backwards.status_code == 409
    assert (
        client.patch(
            f"{API}/assignments/asg_0000000000000000", json={"status": "completed"}
        ).status_code
        == 404
    )
    assert client.patch(url, json={"status": "done"}).status_code == 422


def test_practice_assignment_lifecycle(client: TestClient) -> None:
    asg = assign(
        client, target={"type": "practice", "question_ids": ["q_sle_001", "q_sle_002"]}
    ).json()["assignments"][0]
    asg_id = asg["assignment_id"]

    def status() -> str:
        rows = client.get(f"{API}/assignments?student_id=stu_demo_ali").json()["assignments"]
        return next(r["status"] for r in rows if r["assignment_id"] == asg_id)

    first = attempt(client, "stu_demo_ali", "q_sle_001", assignment_id=asg_id)
    assert status() == "in_progress"
    client.post(f"{API}/practice/attempts/{first}/complete")
    assert status() == "in_progress"  # q_sle_002 still outstanding
    second = attempt(client, "stu_demo_ali", "q_sle_002", assignment_id=asg_id)
    client.post(f"{API}/practice/attempts/{second}/complete")
    assert status() == "completed"


@pytest.mark.parametrize(
    ("student", "question"),
    [("stu_demo_sara", "q_sle_001"), ("stu_demo_ali", "q_sle_003")],
)
def test_attempt_must_match_its_assignment(client: TestClient, student: str, question: str) -> None:
    asg_id = assign(client).json()["assignments"][0]["assignment_id"]
    response = client.post(
        f"{API}/practice/attempts",
        json={"student_id": student, "question_id": question, "assignment_id": asg_id},
    )
    assert response.status_code == 400

"""Cross-module integration: student (P01–P05) → learning engine (P13–P15) → teacher (P06–P10).

One FastAPI app, one temporary SQLite database, real HTTP routes for every module. Only the AI
providers are fakes (CI never calls Groq/Anthropic). Each step uses the API the real UI calls.
"""

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.contracts.learning import ClassTopicInsights, RevisionAssignmentList, StudentTopicEvidence
from app.contracts.practice import Attempt
from app.domains.instructor.llm import get_model_factory
from app.domains.teacher.router import get_processing_providers
from app.main import create_app
from tests.conftest import make_settings
from tests.test_instructor import FakeModel, board_item, reply
from tests.test_processing import FakeLLM, FakeProviders, FakeSTT

API = "/api/v1"
TEACHER, CLASS = "tch_demo_khan", "cls_demo_grade10"
ALI, SARA, HAMZA = "stu_demo_ali", "stu_demo_sara", "stu_demo_hamza"
TOPIC, LESSON = "topic_simultaneous_linear_equations", "lesson_sle_elimination_intro"
SIGN_ERROR = "misc_sle_sign_error_negative_term"


@pytest.fixture
def app_client(tmp_path: Path):
    settings = make_settings(tmp_path, llm_provider="groq", llm_api_key="test-key")
    app = create_app(settings)
    instructor = FakeModel()
    app.dependency_overrides[get_model_factory] = lambda: lambda _settings: instructor
    providers = FakeProviders(settings, FakeSTT(), FakeLLM())
    app.dependency_overrides[get_processing_providers] = lambda: providers
    with TestClient(app) as client:
        client.instructor = instructor  # type: ignore[attr-defined]
        yield client


def ok(response, status: int = 200) -> dict:
    assert response.status_code == status, response.text
    return response.json()


def practise(client: TestClient, student: str, question: str, steps: list[str], **extra) -> dict:
    attempt = ok(
        client.post(
            f"{API}/practice/attempts",
            json={"student_id": student, "question_id": question, **extra},
        ),
        201,
    )
    results = [
        ok(
            client.post(
                f"{API}/practice/attempts/{attempt['attempt_id']}/steps",
                json={"step_index": i, "expression": expression},
            )
        )
        for i, expression in enumerate(steps)
    ]
    return {"attempt": attempt, "results": results}


def test_student_practice_to_teacher_revision_and_back(app_client: TestClient) -> None:
    c = app_client

    # 1. Student (Aiman's classroom) studies the lesson with the AI instructor.
    c.instructor.outputs = [  # type: ignore[attr-defined]
        reply(
            "Add the equations so the y terms cancel.",
            board=[board_item("math", "e1", latex="2x + y = 7")],
        ),
        reply("Yes: after adding, 3x = 9, so x = 3."),
    ]
    session = ok(
        c.post(
            f"{API}/instructor/sessions",
            json={
                "student_id": ALI,
                "mode": "chat",
                "context": {"topic_id": TOPIC, "lesson_id": LESSON},
            },
        ),
        201,
    )
    url = f"{API}/instructor/sessions/{session['session_id']}/messages"
    first = ok(c.post(url, json={"student_id": ALI, "text": "How do I start?"}))
    assert first["instructor_message"]["whiteboard_actions"][0]["type"] == "write_math"
    ok(c.post(url, json={"student_id": ALI, "text": "So x is 3?"}))
    history = c.instructor.calls[1]["messages"]  # type: ignore[attr-defined]
    assert [m["role"] for m in history] == ["user", "assistant", "user"]  # session memory

    # 2. Student practises; Kabeer's engine checks steps, gives a hint and records mistakes.
    ali = practise(c, ALI, "q_sle_001", ["3x = 9", "3*x + 2*y = 9"])
    correct, wrong = ali["results"]
    assert correct["verdict"] == "correct" and correct["method"] == "symbolic"
    assert wrong["verdict"] == "incorrect"
    assert wrong["misconception"]["misconception_id"] == SIGN_ERROR
    ali_id = ali["attempt"]["attempt_id"]
    hint = ok(c.post(f"{API}/practice/attempts/{ali_id}/hints", json={"step_id": None}))
    assert hint["hint_level"] == 1 and hint["text"] and hint["reveals_answer"] is False
    ok(
        c.post(
            f"{API}/practice/attempts/{ali_id}/steps",
            json={"step_index": 2, "expression": "x = 3, y = 1"},
        )
    )
    completed = Attempt.model_validate(ok(c.post(f"{API}/practice/attempts/{ali_id}/complete")))
    assert completed.status == "completed"
    # Saved: a fresh read (as after a refresh) returns the same steps and hint.
    reread = ok(c.get(f"{API}/practice/attempts/{ali_id}"))
    assert len(reread["steps"]) == 3 and len(reread["hints"]) == 1
    practise(c, SARA, "q_sle_001", ["3*x + 2*y = 9"])

    # 3. Teacher (Khizer's dashboard) sees real class insights from those attempts.
    roster = ok(c.get(f"{API}/classes/{CLASS}"))
    assert {s["user_id"] for s in roster["students"]} == {ALI, SARA, HAMZA}
    insights = ClassTopicInsights.model_validate(
        ok(c.get(f"{API}/classes/{CLASS}/topics/{TOPIC}/insights"))
    )
    assert (insights.student_count, insights.students_with_attempts) == (3, 2)
    sign = next(m for m in insights.misconceptions if m.misconception_id == SIGN_ERROR)
    assert set(sign.affected_student_ids) == {ALI, SARA}
    assert sign.concept_id == "concept_sle_elimination"
    evidence = StudentTopicEvidence.model_validate(
        ok(c.get(f"{API}/students/{ALI}/topics/{TOPIC}/evidence"))
    )
    assert (
        evidence.attempts_count == 1 and evidence.misconceptions[0].misconception_id == SIGN_ERROR
    )
    hamza = ok(c.get(f"{API}/students/{HAMZA}/topics/{TOPIC}/evidence"))
    assert hamza["attempts_count"] == 0  # no data is shown as no data, not as mastery

    # 4. Teacher assigns targeted revision (the exact body the teacher form builds).
    created = RevisionAssignmentList.model_validate(
        ok(
            c.post(
                f"{API}/assignments",
                json={
                    "teacher_id": TEACHER,
                    "class_id": CLASS,
                    "student_ids": [ALI],
                    "topic_id": TOPIC,
                    "target": {
                        "type": "practice",
                        "question_ids": ["q_sle_002"],
                        "lesson_id": None,
                    },
                    "focus_misconception_id": SIGN_ERROR,
                    "note": "Watch the signs when you subtract.",
                },
            ),
            201,
        )
    )
    [assignment] = created.assignments
    assert assignment.status == "assigned"
    teacher_list = ok(c.get(f"{API}/assignments", params={"teacher_id": TEACHER}))
    assert [a["assignment_id"] for a in teacher_list["assignments"]] == [assignment.assignment_id]

    # 5. Student opens the assignment (student entry: GET by student, then the practice link
    #    /student/practice/q_sle_002?assignment=...) and completes the revision.
    mine = ok(c.get(f"{API}/assignments", params={"student_id": ALI}))["assignments"]
    assert mine[0]["assignment_id"] == assignment.assignment_id
    revision = practise(
        c, ALI, "q_sle_002", ["2x = 4", "x = 2, y = 3"], assignment_id=assignment.assignment_id
    )
    assert revision["results"][-1]["is_final_answer"] is True
    ok(c.post(f"{API}/practice/attempts/{revision['attempt']['attempt_id']}/complete"))

    # 6. The learning engine updated the assignment; the teacher sees it as completed.
    after = ok(c.get(f"{API}/assignments", params={"teacher_id": TEACHER}))["assignments"]
    assert after[0]["status"] == "completed"
    history = ok(c.get(f"{API}/students/{ALI}/attempts", params={"topic_id": TOPIC}))
    assert assignment.assignment_id in {a["assignment_id"] for a in history["attempts"]}


def test_assigned_question_must_match_and_status_never_goes_back(app_client: TestClient) -> None:
    c = app_client
    body = {
        "teacher_id": TEACHER,
        "class_id": CLASS,
        "student_ids": [ALI],
        "topic_id": TOPIC,
        "target": {"type": "practice", "question_ids": ["q_sle_002"], "lesson_id": None},
    }
    [asg] = ok(c.post(f"{API}/assignments", json=body), 201)["assignments"]
    wrong_question = c.post(
        f"{API}/practice/attempts",
        json={"student_id": ALI, "question_id": "q_sle_001", "assignment_id": asg["assignment_id"]},
    )
    assert wrong_question.status_code in (400, 422)
    other_student = c.post(
        f"{API}/practice/attempts",
        json={
            "student_id": SARA,
            "question_id": "q_sle_002",
            "assignment_id": asg["assignment_id"],
        },
    )
    assert other_student.status_code in (400, 422)
    ok(c.patch(f"{API}/assignments/{asg['assignment_id']}", json={"status": "completed"}))
    back = c.patch(f"{API}/assignments/{asg['assignment_id']}", json={"status": "assigned"})
    assert back.status_code in (400, 409, 422)


def test_all_three_modules_share_one_database_and_seed(app_client: TestClient) -> None:
    c = app_client
    identities = ok(c.get(f"{API}/dev/identities"))
    assert {t["user_id"] for t in identities["teachers"]} >= {TEACHER}
    assert {s["user_id"] for s in identities["students"]} >= {ALI, SARA, HAMZA}
    # Teacher recordings and student/teacher learning data coexist in the same app/database.
    upload = c.post(
        f"{API}/teacher/recordings",
        data={"teacher_id": TEACHER, "class_id": CLASS, "title": "Elimination", "topic_id": TOPIC},
        files={"file": ("a.wav", b"RIFF\x24\x00\x00\x00WAVEfmt " + b"\x00" * 64, "audio/wav")},
    )
    assert upload.status_code == 201, upload.text
    assert ok(c.get(f"{API}/teacher/recordings", params={"teacher_id": TEACHER}))["recordings"]
    assert ok(c.get(f"{API}/curriculum/lessons/{LESSON}"))["lesson_id"] == LESSON
    health = ok(c.get(f"{API}/health"))
    assert json.dumps(health)  # serialisable, no secrets
    assert "test-key" not in json.dumps(health)


def test_every_contract_route_is_registered_once(app_client: TestClient) -> None:
    spec = ok(app_client.get("/openapi.json"))
    operations = [
        (method.upper(), path)
        for path, item in spec["paths"].items()
        for method in item
        if method in {"get", "post", "put", "patch", "delete"}
    ]
    assert len(operations) == len(set(operations))
    expected = {
        ("POST", "/api/v1/instructor/sessions"),
        ("GET", "/api/v1/instructor/sessions/{session_id}"),
        ("POST", "/api/v1/instructor/sessions/{session_id}/messages"),
        ("POST", "/api/v1/practice/attempts"),
        ("GET", "/api/v1/practice/attempts/{attempt_id}"),
        ("POST", "/api/v1/practice/attempts/{attempt_id}/steps"),
        ("POST", "/api/v1/practice/attempts/{attempt_id}/hints"),
        ("PUT", "/api/v1/practice/attempts/{attempt_id}/annotations"),
        ("POST", "/api/v1/practice/attempts/{attempt_id}/complete"),
        ("GET", "/api/v1/students/{student_id}/attempts"),
        ("GET", "/api/v1/students/{student_id}/topics/{topic_id}/evidence"),
        ("GET", "/api/v1/classes/{class_id}"),
        ("GET", "/api/v1/classes/{class_id}/topics/{topic_id}/insights"),
        ("POST", "/api/v1/assignments"),
        ("GET", "/api/v1/assignments"),
        ("PATCH", "/api/v1/assignments/{assignment_id}"),
        ("POST", "/api/v1/teacher/recordings"),
        ("POST", "/api/v1/teacher/recordings/{recording_id}/process"),
        ("GET", "/api/v1/teacher/recordings/{recording_id}/transcript/views/{mode}"),
        ("POST", "/api/v1/teacher/recordings/{recording_id}/questions"),
        ("POST", "/api/v1/teacher/recordings/{recording_id}/feedback/generate"),
    }
    assert expected <= set(operations)

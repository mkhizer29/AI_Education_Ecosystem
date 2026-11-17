"""Every not-yet-built endpoint must answer 501 with the owning Linear issue.

When you implement an endpoint, delete its row here and add real tests in your domain.
"""

import pytest
from fastapi.testclient import TestClient

ATT = "att_5b7e2a9c1d3f4e60"
REC = "rec_9e8d7c6b5a493827"
SES = "ses_3f9a1c2b7d4e4b0a"
TOPIC = "topic_simultaneous_linear_equations"

PLACEHOLDERS = [
    # (method, path, json body, issue)
    (
        "post",
        "/api/v1/instructor/sessions",
        {"student_id": "stu_demo_ali", "context": {"topic_id": TOPIC}},
        "P02",
    ),
    ("get", f"/api/v1/instructor/sessions/{SES}", None, "P02"),
    (
        "post",
        f"/api/v1/instructor/sessions/{SES}/messages",
        {"student_id": "stu_demo_ali", "text": "Hi"},
        "P02",
    ),
    (
        "post",
        "/api/v1/practice/attempts",
        {"student_id": "stu_demo_ali", "question_id": "q_sle_001"},
        "P15",
    ),
    ("get", f"/api/v1/practice/attempts/{ATT}", None, "P15"),
    (
        "post",
        f"/api/v1/practice/attempts/{ATT}/steps",
        {"step_index": 0, "expression": "x=3"},
        "P13",
    ),
    ("post", f"/api/v1/practice/attempts/{ATT}/hints", {}, "P14"),
    ("put", f"/api/v1/practice/attempts/{ATT}/annotations", {"annotations": []}, "P15"),
    ("post", f"/api/v1/practice/attempts/{ATT}/complete", None, "P15"),
    ("get", "/api/v1/students/stu_demo_ali/attempts", None, "P15"),
    ("get", f"/api/v1/students/stu_demo_ali/topics/{TOPIC}/evidence", None, "P15"),
    ("get", "/api/v1/classes/cls_demo_grade10", None, "P15"),
    ("get", f"/api/v1/classes/cls_demo_grade10/topics/{TOPIC}/insights", None, "P15"),
    ("get", "/api/v1/assignments?student_id=stu_demo_ali", None, "P15"),
    ("patch", "/api/v1/assignments/asg_4a5b6c7d8e9f0a1b", {"status": "completed"}, "P15"),
    ("get", "/api/v1/teacher/recordings", None, "P07"),
    ("get", f"/api/v1/teacher/recordings/{REC}", None, "P07"),
    ("post", f"/api/v1/teacher/recordings/{REC}/process", None, "P08"),
    ("get", f"/api/v1/teacher/recordings/{REC}/transcript", None, "P08"),
    ("get", f"/api/v1/teacher/recordings/{REC}/summary", None, "P08"),
    (
        "post",
        f"/api/v1/teacher/recordings/{REC}/questions",
        {"teacher_id": "tch_demo_khan", "question": "What did I cover?"},
        "P09",
    ),
    ("get", f"/api/v1/teacher/recordings/{REC}/feedback", None, "P10"),
]


@pytest.mark.parametrize(("method", "path", "body", "issue"), PLACEHOLDERS)
def test_placeholder_returns_501(client: TestClient, method, path, body, issue) -> None:
    response = client.request(method.upper(), path, json=body)
    assert response.status_code == 501, response.text
    error = response.json()["error"]
    assert error["code"] == "not_implemented"
    assert error["details"]["issue"] == issue


def test_upload_placeholder_accepts_multipart(client: TestClient) -> None:
    response = client.post(
        "/api/v1/teacher/recordings",
        data={"teacher_id": "tch_demo_khan", "class_id": "cls_demo_grade10", "title": "Demo"},
        files={"file": ("lesson.mp3", b"fake-bytes", "audio/mpeg")},
    )
    assert response.status_code == 501
    assert response.json()["error"]["details"]["issue"] == "P07"


def test_placeholder_still_validates_request_body(client: TestClient) -> None:
    response = client.post(
        f"/api/v1/practice/attempts/{ATT}/steps", json={"step_index": -1, "expression": ""}
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"

"""Every not-yet-built endpoint must answer 501 with the owning Linear issue.

When you implement an endpoint, delete its row here and add real tests in your domain.
P07 (recording upload/list/get) is implemented: see test_recordings.py.
P08 (process, transcript, summary) is implemented: see test_processing.py.
P09 (Virtual TA questions) is implemented: see test_qa.py.
P10 (teaching feedback) is implemented: see test_feedback.py.
P13–P15 (practice engine, learning intelligence) are implemented: see test_practice_api.py,
test_progress_api.py, test_step_checker.py and test_hint_generator.py.
P02 (instructor sessions/messages) is implemented: see test_instructor.py.
"""

import pytest
from fastapi.testclient import TestClient

ATT = "att_5b7e2a9c1d3f4e60"  # validation runs before any lookup, so it need not exist

# Every contract endpoint is implemented after the P02 + P07–P10 + P13–P15 merges. Add a row here
# (method, path, json body, issue) if a new placeholder endpoint is ever introduced.
PLACEHOLDERS: list[tuple[str, str, dict | None, str]] = []


@pytest.mark.parametrize(("method", "path", "body", "issue"), PLACEHOLDERS)
def test_placeholder_returns_501(client: TestClient, method, path, body, issue) -> None:
    response = client.request(method.upper(), path, json=body)
    assert response.status_code == 501, response.text
    error = response.json()["error"]
    assert error["code"] == "not_implemented"
    assert error["details"]["issue"] == issue


def test_placeholder_still_validates_request_body(client: TestClient) -> None:
    response = client.post(
        f"/api/v1/practice/attempts/{ATT}/steps", json={"step_index": -1, "expression": ""}
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"

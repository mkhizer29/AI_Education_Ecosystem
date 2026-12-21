"""Practice engine API (P13 step checking, P14 hints, P15 attempts) against a seeded DB."""

import pytest
from fastapi.testclient import TestClient

from app.contracts.practice import Attempt, Hint, StepCheckResult

API = "/api/v1"
STUDENT = "stu_demo_ali"


def start(client: TestClient, question_id: str = "q_sle_001", **extra) -> dict:
    response = client.post(
        f"{API}/practice/attempts",
        json={"student_id": STUDENT, "question_id": question_id, **extra},
    )
    assert response.status_code == 201, response.text
    return Attempt.model_validate(response.json()).model_dump(mode="json")


def step(client: TestClient, attempt_id: str, index: int, expression: str, **extra) -> dict:
    response = client.post(
        f"{API}/practice/attempts/{attempt_id}/steps",
        json={"step_index": index, "expression": expression, **extra},
    )
    assert response.status_code == 200, response.text
    return StepCheckResult.model_validate(response.json()).model_dump(mode="json")


def hint(client: TestClient, attempt_id: str, step_id: str | None = None):
    return client.post(f"{API}/practice/attempts/{attempt_id}/hints", json={"step_id": step_id})


def error_code(response) -> str:
    return response.json()["error"]["code"]


# --- Attempts ---------------------------------------------------------------------------------
def test_start_attempt(client: TestClient) -> None:
    attempt = start(client)
    assert attempt["attempt_id"].startswith("att_")
    assert attempt["topic_id"] == "topic_simultaneous_linear_equations"
    assert attempt["status"] == "in_progress"
    assert attempt["mode"] == "guided"
    assert attempt["steps"] == attempt["hints"] == attempt["annotations"] == []
    assert attempt["started_at"].endswith("Z") and attempt["completed_at"] is None
    assert client.get(f"{API}/practice/attempts/{attempt['attempt_id']}").json() == attempt


@pytest.mark.parametrize(
    ("body", "status"),
    [
        ({"student_id": "stu_nobody", "question_id": "q_sle_001"}, 404),
        ({"student_id": "tch_demo_khan", "question_id": "q_sle_001"}, 422),  # wrong ID prefix
        ({"student_id": STUDENT, "question_id": "q_missing"}, 404),
        ({"student_id": STUDENT, "question_id": "q_sle_001", "assignment_id": "asg_none"}, 404),
        ({"student_id": STUDENT, "question_id": "q_sle_001", "mode": "speed"}, 422),
    ],
)
def test_start_attempt_rejects_bad_input(client: TestClient, body: dict, status: int) -> None:
    assert client.post(f"{API}/practice/attempts", json=body).status_code == status


def test_unknown_attempt_is_404(client: TestClient) -> None:
    missing = "att_0000000000000000"
    assert client.get(f"{API}/practice/attempts/{missing}").status_code == 404
    response = client.post(
        f"{API}/practice/attempts/{missing}/steps", json={"step_index": 0, "expression": "x=1"}
    )
    assert response.status_code == 404
    assert error_code(response) == "not_found"


# --- Step checking ----------------------------------------------------------------------------
def test_full_solution_flow(client: TestClient) -> None:
    attempt_id = start(client)["attempt_id"]
    first = step(client, attempt_id, 0, "3x = 9", latex="3x = 9")
    assert first["verdict"] == "correct"
    assert first["is_final_answer"] is False
    assert first["method"] == "symbolic"

    solved_x = step(client, attempt_id, 1, "x = 3")
    assert solved_x["is_final_answer"] is False
    assert solved_x["feedback"] == "Correct. Now find y."

    step(client, attempt_id, 2, "3 - y = 2")
    final = step(client, attempt_id, 3, "y = 1")
    assert final["is_final_answer"] is True
    assert final["feedback"] == "Correct. That completes the question."

    attempt = client.get(f"{API}/practice/attempts/{attempt_id}").json()
    assert [s["expression"] for s in attempt["steps"]] == ["3x = 9", "x = 3", "3 - y = 2", "y = 1"]
    assert attempt["steps"][0]["latex"] == "3x = 9"
    assert attempt["steps"][3]["result"]["is_final_answer"] is True
    assert attempt["status"] == "in_progress"  # completion is explicit


def test_only_the_first_completing_step_is_final(client: TestClient) -> None:
    attempt_id = start(client)["attempt_id"]
    assert step(client, attempt_id, 0, "x = 3, y = 1")["is_final_answer"] is True
    again = step(client, attempt_id, 1, "y = 1")
    assert again["verdict"] == "correct"
    assert again["is_final_answer"] is False
    steps = client.get(f"{API}/practice/attempts/{attempt_id}").json()["steps"]
    assert [s["result"]["is_final_answer"] for s in steps] == [True, False]


def test_both_answers_in_one_step_is_final(client: TestClient) -> None:
    attempt_id = start(client)["attempt_id"]
    assert step(client, attempt_id, 0, "x = 3, y = 1")["is_final_answer"] is True


def test_incorrect_step_reports_misconception(client: TestClient) -> None:
    attempt_id = start(client)["attempt_id"]
    result = step(client, attempt_id, 0, "3*x + 2*y = 9")
    assert result["verdict"] == "incorrect"
    assert result["misconception"]["misconception_id"] == "misc_sle_sign_error_negative_term"
    assert result["misconception"]["label"] == "Sign error with a negative term"
    assert result["feedback"]
    stored = client.get(f"{API}/practice/attempts/{attempt_id}").json()["steps"][0]["result"]
    assert stored == result


def test_unsupported_step(client: TestClient) -> None:
    attempt_id = start(client)["attempt_id"]
    result = step(client, attempt_id, 0, "z = 4")
    assert result["verdict"] == "unsupported"
    assert result["method"] == "none"
    assert "x, y" in result["feedback"]


def test_resubmitting_a_step_keeps_history(client: TestClient) -> None:
    attempt_id = start(client)["attempt_id"]
    step(client, attempt_id, 0, "3x + 2y = 9")
    step(client, attempt_id, 0, "3x = 9")
    steps = client.get(f"{API}/practice/attempts/{attempt_id}").json()["steps"]
    assert [(s["step_index"], s["result"]["verdict"]) for s in steps] == [
        (0, "incorrect"),
        (0, "correct"),
    ]


def test_step_index_cannot_skip_ahead(client: TestClient) -> None:
    attempt_id = start(client)["attempt_id"]
    response = client.post(
        f"{API}/practice/attempts/{attempt_id}/steps", json={"step_index": 2, "expression": "x=3"}
    )
    assert response.status_code == 409
    assert response.json()["error"]["details"]["expected_max_step_index"] == 0


def test_step_validation(client: TestClient) -> None:
    attempt_id = start(client)["attempt_id"]
    for body in (
        {"step_index": -1, "expression": "x = 3"},
        {"step_index": 0, "expression": ""},
        {"step_index": 0, "expression": "x" * 501},
        {"step_index": 0, "expression": "x = 3", "input_format": "latex"},
        {"step_index": 0, "expression": "x = 3", "unknown": 1},
    ):
        response = client.post(f"{API}/practice/attempts/{attempt_id}/steps", json=body)
        assert response.status_code == 422, body


# --- Hints ------------------------------------------------------------------------------------
def test_hint_ladder_for_next_step(client: TestClient) -> None:
    attempt_id = start(client)["attempt_id"]
    hints = [Hint.model_validate(hint(client, attempt_id).json()) for _ in range(3)]
    assert [h.hint_level for h in hints] == [1, 2, 3]
    assert all(h.reveals_answer is False and h.step_id is None for h in hints)
    assert hints[2].text == "Next step: Add the equations to eliminate y."

    exhausted = hint(client, attempt_id)
    assert exhausted.status_code == 409
    assert exhausted.json()["error"]["details"]["max_hint_level"] == 3

    attempt = client.get(f"{API}/practice/attempts/{attempt_id}").json()
    assert [h["hint_level"] for h in attempt["hints"]] == [1, 2, 3]


def test_hint_ladder_resets_after_progress(client: TestClient) -> None:
    attempt_id = start(client)["attempt_id"]
    hint(client, attempt_id)
    hint(client, attempt_id)
    step(client, attempt_id, 0, "3x = 9")
    after = hint(client, attempt_id).json()
    assert after["hint_level"] == 1
    assert "divide" in after["text"].lower() or "own" in after["text"].lower()


def test_restating_facts_does_not_reset_the_hint_ladder(client: TestClient) -> None:
    attempt_id = start(client)["attempt_id"]
    for _ in range(3):
        hint(client, attempt_id)
    step(client, attempt_id, 0, "1 = 1")  # always true: uncertain
    step(client, attempt_id, 0, "2x + y = 7")  # correct, but only restates the question
    assert hint(client, attempt_id).status_code == 409


def test_hint_about_a_correct_step_uses_the_next_step_ladder(client: TestClient) -> None:
    attempt_id = start(client)["attempt_id"]
    good = step(client, attempt_id, 0, "2x + y = 7")
    levels = [hint(client, attempt_id, good["step_id"]).json() for _ in range(3)]
    assert [h["hint_level"] for h in levels] == [1, 2, 3]
    assert all(h["step_id"] is None for h in levels)
    assert hint(client, attempt_id).status_code == 409  # same ladder


def test_hint_about_an_incorrect_step(client: TestClient) -> None:
    attempt_id = start(client)["attempt_id"]
    wrong = step(client, attempt_id, 0, "3x + 2y = 9")
    first = hint(client, attempt_id, wrong["step_id"]).json()
    second = hint(client, attempt_id, wrong["step_id"]).json()
    assert (first["hint_level"], second["hint_level"]) == (1, 2)
    assert first["step_id"] == wrong["step_id"]
    assert first["misconception_id"] == "misc_sle_sign_error_negative_term"
    assert "cancels out" in first["text"]
    assert "Added -y" in second["text"]
    # A separate ladder: next-step hints still start at level 1.
    assert hint(client, attempt_id).json()["hint_level"] == 1


def test_hint_unknown_step_is_404(client: TestClient) -> None:
    attempt_id = start(client)["attempt_id"]
    assert hint(client, attempt_id, "step_0000000000000000").status_code == 404


def test_exam_mode_has_no_hints(client: TestClient) -> None:
    attempt_id = start(client, mode="exam")["attempt_id"]
    response = hint(client, attempt_id)
    assert response.status_code == 409
    assert error_code(response) == "conflict"


def test_hints_never_reveal_the_answer_in_a_full_run(client: TestClient) -> None:
    for question_id, answers in (
        ("q_sle_001", ["x = 3", "y = 1"]),
        ("q_sle_002", ["x = 2", "y = 3"]),
        ("q_sle_003", ["x = 2", "y = 3"]),
    ):
        attempt_id = start(client, question_id)["attempt_id"]
        for _ in range(3):
            text = hint(client, attempt_id).json()["text"].replace(" ", "")
            assert not any(a.replace(" ", "") in text for a in answers), text


# --- Annotations ------------------------------------------------------------------------------
ANNOTATION = {
    "annotation_id": "ann_1f2e3d4c5b6a7980",
    "target": "question",
    "kind": "highlight",
    "data": {"start": 0, "end": 12, "color": "yellow"},
    "created_at": "2026-11-17T09:05:00Z",
}


def test_save_annotations_replaces_list(client: TestClient) -> None:
    attempt_id = start(client)["attempt_id"]
    url = f"{API}/practice/attempts/{attempt_id}/annotations"
    saved = client.put(url, json={"annotations": [ANNOTATION]})
    assert saved.status_code == 200
    assert saved.json()["annotations"] == [ANNOTATION]
    cleared = client.put(url, json={"annotations": []})
    assert cleared.json()["annotations"] == []


def test_duplicate_annotation_ids_rejected(client: TestClient) -> None:
    attempt_id = start(client)["attempt_id"]
    response = client.put(
        f"{API}/practice/attempts/{attempt_id}/annotations",
        json={"annotations": [ANNOTATION, ANNOTATION]},
    )
    assert response.status_code == 422
    assert response.json()["error"]["details"]["duplicate_annotation_ids"] == [
        ANNOTATION["annotation_id"]
    ]


# --- Completion -------------------------------------------------------------------------------
def test_complete_attempt(client: TestClient) -> None:
    attempt_id = start(client)["attempt_id"]
    step(client, attempt_id, 0, "x = 3, y = 1")
    completed = client.post(f"{API}/practice/attempts/{attempt_id}/complete")
    assert completed.status_code == 200
    body = completed.json()
    assert body["status"] == "completed" and body["completed_at"].endswith("Z")

    again = client.post(f"{API}/practice/attempts/{attempt_id}/complete")
    assert again.status_code == 409
    for response in (
        client.post(
            f"{API}/practice/attempts/{attempt_id}/steps",
            json={"step_index": 1, "expression": "x=3"},
        ),
        hint(client, attempt_id),
    ):
        assert response.status_code == 409
    # Annotations stay editable after completion (review notes).
    assert (
        client.put(
            f"{API}/practice/attempts/{attempt_id}/annotations", json={"annotations": [ANNOTATION]}
        ).status_code
        == 200
    )


def test_stopping_after_one_unknown_is_recorded(client: TestClient) -> None:
    attempt_id = start(client)["attempt_id"]
    step(client, attempt_id, 0, "3x = 9")
    step(client, attempt_id, 1, "x = 3")
    body = client.post(f"{API}/practice/attempts/{attempt_id}/complete").json()
    last = body["steps"][-1]["result"]
    assert last["verdict"] == "correct"
    assert last["misconception"]["misconception_id"] == "misc_sle_incomplete_solution"
    assert body["steps"][0]["result"]["misconception"] is None


def test_finished_solution_is_not_tagged_incomplete(client: TestClient) -> None:
    attempt_id = start(client)["attempt_id"]
    step(client, attempt_id, 0, "x = 3")
    step(client, attempt_id, 1, "y = 1")
    body = client.post(f"{API}/practice/attempts/{attempt_id}/complete").json()
    assert all(s["result"]["misconception"] is None for s in body["steps"])

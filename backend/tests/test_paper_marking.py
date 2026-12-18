"""E06 — step-based marking of supported questions and the worked review.

A fixed suite of sample working for the seeded simultaneous-equation questions, each with the
score a mark scheme gives it (M = method, A = accuracy, A dependent on M), so scores stay
consistent. Then the endpoint: a submitted attempt is marked per question; unrecognised work is
flagged `needs_review` with only a provisional score and is kept out of the total; blank and
unconfirmed handwriting; marking before submitting is refused.
"""

import base64
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.contracts.curriculum import QuestionWithReference
from app.domains.papers.marking_service import mark_question, original_equations
from app.domains.papers.recognition import RecognisedLine
from app.domains.papers.router import get_handwriting_recognizer

SEED = Path(__file__).resolve().parents[1] / "seed" / "curriculum.json"
QUESTIONS = {
    q["question_id"]: QuestionWithReference.model_validate(q)
    for q in json.loads(SEED.read_text(encoding="utf-8"))["questions"]
}

# (question, max marks, lines, expected score, {code index: step index or None})
CASES = [
    pytest.param(
        "q_sle_001", 3, ["3x = 9", "x = 3", "3 - y = 2", "y = 1"], 3, [0, 1, 3], id="full-working"
    ),
    pytest.param("q_sle_001", 3, ["x = 3, y = 1"], 0, [None, None, None], id="answer-only"),
    pytest.param(
        "q_sle_001", 3, ["3x = 9", "x = 3", "3 - y = 2", "y = 5"], 2, [0, 1, None], id="wrong-y"
    ),
    pytest.param(
        "q_sle_001", 3, ["3x + 2y = 9", "x = 3"], 0, [None, None, None], id="sign-error-then-guess"
    ),
    pytest.param(
        "q_sle_003",
        4,
        ["9x - 3y = 9", "11x = 22", "x = 2", "6 - y = 3", "y = 3"],
        4,
        [0, 1, 2, 4],
        id="scale-eliminate-solve",
    ),
    pytest.param(
        "q_sle_003", 4, ["9x - 3y = 9", "11x = 20"], 1, [0, None, None, None], id="scale-only"
    ),
    pytest.param(
        "q_sle_003",
        4,
        ["11x = 22", "x = 2", "y = 3"],
        4,
        [0, 0, 1, 2],
        id="combine-implied-by-elimination",
    ),
    pytest.param(
        "q_sle_003",
        4,
        ["2x + 3y = 13", "x = 2", "y = 3"],
        0,
        [None, None, None, None],
        id="restating-the-question-earns-nothing",
    ),
]


@pytest.mark.parametrize(("question_id", "max_marks", "lines", "score", "where"), CASES)
def test_sample_working_gets_the_mark_scheme_score(
    question_id, max_marks, lines, score, where
) -> None:
    question = QUESTIONS[question_id]
    points, steps, awarded, _ = mark_question(lines, question, max_marks)
    assert awarded == score
    assert [p.step_index if p.awarded else None for p in points] == where
    assert len(points) == max_marks
    # Marking is deterministic: the same working always gets the same marks.
    again = mark_question(lines, question, max_marks)
    assert again[0] == points and again[1] == steps


def test_marks_are_explained_per_point_and_step() -> None:
    points, steps, _, _ = mark_question(
        ["3x = 9", "x = 3", "3 - y = 2", "y = 5"], QUESTIONS["q_sle_001"], 3
    )
    assert [(p.code, p.category) for p in points] == [("M1", "M"), ("A1", "A"), ("A1", "A")]
    assert points[2].description == "Correct value: y = 1"
    assert points[2].note == "Line 4 gives a wrong value."
    assert steps[0].earned == ["M1"] and steps[1].earned == ["A1"]
    assert steps[3].verdict == "incorrect" and steps[3].feedback

    bare, _, _, _ = mark_question(["x = 3, y = 1"], QUESTIONS["q_sle_001"], 3)
    assert "no method is shown" in bare[1].note


def test_given_equations_are_read_from_the_question() -> None:
    assert len(original_equations(QUESTIONS["q_sle_003"]) or []) == 2


# --- Endpoint ------------------------------------------------------------------------------------

URL = "/api/v1/papers"
STUDENT = "stu_demo_ali"
PAPER = "paper_sle_exam_style_b"  # Q1 q_sle_002 (3), Q2 q_sle_003 (4), Q3 q_sle_001 (3)


def sit(client: TestClient, answers: dict[str, str], mode="exam") -> dict:
    session = client.post(
        f"{URL}/{PAPER}/sessions", json={"student_id": STUDENT, "mode": mode}
    ).json()
    saved = client.put(
        f"{URL}/sessions/{session['session_id']}",
        json={
            "student_id": STUDENT,
            "version": session["version"],
            "current_page": 1,
            "zoom": 100,
            "answers": [{"paper_question_id": k, "text": v} for k, v in answers.items()],
        },
    )
    assert saved.status_code == 200, saved.text
    return saved.json()


def submit(client, session) -> None:
    response = client.post(
        f"{URL}/sessions/{session['session_id']}/submit", json={"student_id": STUDENT}
    )
    assert response.status_code == 200


def mark(client, session):
    return client.post(
        f"{URL}/sessions/{session['session_id']}/marking", json={"student_id": STUDENT}
    )


def test_submitted_attempt_is_marked_with_review_flags(client) -> None:
    session = sit(
        client,
        {
            "pq_sle_exam_style_b_01": "2x = 4\nx = 2\n2 + 2y = 8\ny = 3",  # 3/3
            "pq_sle_exam_style_b_02": "multiply the second by 3\n11x = 22\nx = 2",  # unread line
        },
    )
    assert mark(client, session).json()["error"]["details"]["reason"] == "not_submitted"
    submit(client, session)

    response = mark(client, session)
    assert response.status_code == 201, response.text
    marking = response.json()
    by_number = {q["question_number"]: q for q in marking["questions"]}

    full = by_number["1"]
    assert (full["status"], full["awarded"], full["max_marks"]) == ("marked", 3, 3)
    assert full["source"] == "typed"
    assert [s["earned"] for s in full["steps"]] == [["M1"], ["A1"], [], ["A1"]]
    assert full["worked_solution"][0]["explanation"].startswith("Subtract the second equation")

    flagged = by_number["2"]
    assert flagged["status"] == "needs_review"
    assert flagged["awarded"] is None and flagged["provisional"] == 3  # M1 M1 A1 (x), no y
    assert "Line 1 ('multiply the second by 3') couldn't be checked" in flagged["review_reason"]

    blank = by_number["3"]
    assert (blank["status"], blank["awarded"], blank["source"]) == ("blank", 0, None)

    assert marking["total_awarded"] == 3
    assert marking["total_marked"] == 6  # Q1 + Q3; Q2 waits for a teacher
    assert marking["max_marks"] == 10
    assert marking["needs_review_count"] == 1
    assert (marking["mode"], marking["attempt"]) == ("exam", 1)

    latest = client.get(
        f"{URL}/sessions/{session['session_id']}/marking", params={"student_id": STUDENT}
    ).json()
    assert latest["marking_id"] == marking["marking_id"]


def test_unconfirmed_handwriting_is_flagged_not_graded(client) -> None:
    class Unsure:
        name, model = "fake", "fake"

        def recognise(self, image_png, *, variables, band):
            return [RecognisedLine("2x = 4", 0.5, 0.3, 0.35)]

    client.app.dependency_overrides[get_handwriting_recognizer] = lambda: Unsure()
    session = sit(client, {}, mode="guided")
    client.put(
        f"{URL}/sessions/{session['session_id']}/ink/1",
        json={
            "student_id": STUDENT,
            "version": None,
            "page_height": 1414,
            "marks": [
                {
                    "mark_id": "mk_1",
                    "kind": "pen",
                    "color": "#111827",
                    "width": 3,
                    "points": [[100, 450], [200, 455]],
                    "created_at": "2026-12-18T09:00:00Z",
                }
            ],
        },
    )
    png = base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"\x00" * 64).decode()
    snap = client.post(
        f"{URL}/sessions/{session['session_id']}/snapshots",
        json={
            "student_id": STUDENT,
            "page": 1,
            "paper_question_id": "pq_sle_exam_style_b_01",
            "image_png_base64": png,
        },
    ).json()
    checked = client.post(
        f"{URL}/sessions/{session['session_id']}/analyses",
        json={
            "student_id": STUDENT,
            "paper_question_id": "pq_sle_exam_style_b_01",
            "source": "handwriting",
            "snapshot_id": snap["snapshot_id"],
        },
    ).json()
    assert checked["status"] == "needs_confirmation"
    submit(client, session)

    q1 = mark(client, session).json()["questions"][0]
    assert (q1["status"], q1["source"], q1["provisional"]) == ("needs_review", "handwriting", 0)
    assert "wasn't confirmed" in q1["review_reason"]


def test_marking_is_private_and_needs_a_marking_to_read(client) -> None:
    session = sit(client, {"pq_sle_exam_style_b_01": "x = 2"})
    missing = client.get(
        f"{URL}/sessions/{session['session_id']}/marking", params={"student_id": STUDENT}
    )
    assert missing.status_code == 404
    other = client.post(
        f"{URL}/sessions/{session['session_id']}/marking", json={"student_id": "stu_demo_sara"}
    )
    assert other.status_code == 404

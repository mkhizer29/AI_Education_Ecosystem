"""E03 — step-aware analysis of typed and handwritten past-paper working.

Normal paths: typed working is checked line by line (correct, wrong with a named misconception,
unfinished); handwriting read with high confidence is checked with its place on the page; typed
notes on the page are checked without a recogniser. Confidence gates: low-confidence or
unreadable handwriting asks for confirmation and marks nothing, then the confirmed lines are
checked; pen working with no recogniser answers `recognition_unavailable`. Failure paths: wrong
student, question from another paper, snapshot for another question, reader failures.
"""

import base64

import pytest
from fastapi.testclient import TestClient

from app.domains.papers.recognition import (
    RecognisedLine,
    build_recognizer,
    parse_lines,
)
from app.domains.papers.router import get_handwriting_recognizer
from app.domains.teacher.providers import ProviderError

URL = "/api/v1/papers"
STUDENT = "stu_demo_ali"
PAPER = "paper_sle_practice_set_a"
Q1 = "pq_sle_practice_set_a_01"  # 2x + y = 7, x - y = 2 → x = 3, y = 1 (page 2, top band)
Q2 = "pq_sle_practice_set_a_02"  # 3x + 2y = 12, x + 2y = 8 → x = 2, y = 3
PNG = base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"\x00" * 64).decode()
HEIGHT = 1414


class FakeRecognizer:
    name = "fake"
    model = "fake-vision"

    def __init__(self, lines=None, error: ProviderError | None = None) -> None:
        self.lines = lines or []
        self.error = error
        self.calls: list[dict] = []

    def recognise(self, image_png, *, variables, band):
        self.calls.append({"bytes": len(image_png), "variables": variables, "band": band})
        if self.error:
            raise self.error
        return self.lines


@pytest.fixture
def session(client: TestClient) -> dict:
    return client.post(f"{URL}/{PAPER}/sessions", json={"student_id": STUDENT}).json()


def use(client: TestClient, recognizer) -> None:
    client.app.dependency_overrides[get_handwriting_recognizer] = lambda: recognizer


def type_answer(client, session, text, question=Q1) -> None:
    response = client.put(
        f"{URL}/sessions/{session['session_id']}",
        json={
            "student_id": STUDENT,
            "version": session["version"],
            "current_page": 2,
            "zoom": 100,
            "answers": [{"paper_question_id": question, "text": text}],
        },
    )
    assert response.status_code == 200, response.text


def analyse(client, session, **body):
    return client.post(
        f"{URL}/sessions/{session['session_id']}/analyses",
        json={"student_id": STUDENT, "paper_question_id": Q1, "source": "typed", **body},
    )


def pen(mark_id, y):
    return {
        "mark_id": mark_id,
        "kind": "pen",
        "color": "#111827",
        "width": 3,
        "points": [[120, y], [200, y + 4], [260, y - 2]],
        "created_at": "2026-12-18T09:00:00Z",
    }


def note(mark_id, y, text):
    return {
        "mark_id": mark_id,
        "kind": "text",
        "color": "#111827",
        "width": 3,
        "points": [[120, y]],
        "text": text,
        "created_at": "2026-12-18T09:00:00Z",
    }


def snapshot_of(client, session, marks, image=True, question=Q1) -> str:
    saved = client.put(
        f"{URL}/sessions/{session['session_id']}/ink/2",
        json={"student_id": STUDENT, "version": None, "page_height": HEIGHT, "marks": marks},
    )
    assert saved.status_code == 200, saved.text
    body = {"student_id": STUDENT, "page": 2, "paper_question_id": question}
    if image:
        body["image_png_base64"] = PNG
    response = client.post(f"{URL}/sessions/{session['session_id']}/snapshots", json=body)
    assert response.status_code == 201, response.text
    return response.json()["snapshot_id"]


# --- Typed working -----------------------------------------------------------------------------


def test_typed_working_that_is_all_correct_reaches_the_answer(client, session) -> None:
    type_answer(client, session, "3x = 9\nx = 3\n\n3 - y = 2\ny = 1")
    response = analyse(client, session)
    assert response.status_code == 201, response.text
    result = response.json()
    assert result["status"] == "analysed"
    assert result["question_number"] == "1"
    assert [s["verdict"] for s in result["steps"]] == ["correct"] * 4
    assert [s["location"]["line"] for s in result["steps"]] == [1, 2, 3, 4]
    assert result["steps"][0]["location"]["page"] == 2
    assert result["steps"][0]["location"]["region"] == {"top": 0.06, "bottom": 0.44}
    assert result["first_divergence"] is None
    assert result["final_answer_reached"] is True
    assert "reached the answer" in result["summary"]


def test_typed_working_points_at_the_first_wrong_line_and_names_the_misconception(
    client, session
) -> None:
    type_answer(client, session, "3x + 2y = 9\nx = 3")
    result = analyse(client, session).json()
    assert result["status"] == "analysed"
    first = result["steps"][0]
    assert first["verdict"] == "incorrect"
    assert first["misconception"]["misconception_id"] == "misc_sle_sign_error_negative_term"
    assert result["first_divergence"] == 0
    assert result["summary"].startswith("Line 1 is where your working first goes wrong.")
    assert result["final_answer_reached"] is False


def test_unfinished_and_uncheckable_lines_are_never_called_wrong(client, session) -> None:
    type_answer(client, session, "add the two equations\n3x = 9")
    result = analyse(client, session).json()
    assert [s["verdict"] for s in result["steps"]] == ["unsupported", "correct"]
    assert result["first_divergence"] is None
    assert result["final_answer_reached"] is False
    assert "No mistakes so far" in result["summary"]
    assert "x = ..., y = ..." in result["summary"]


def test_empty_answer_is_reported_as_empty(client, session) -> None:
    result = analyse(client, session).json()
    assert result["status"] == "empty"
    assert result["steps"] == []


# --- Handwriting -------------------------------------------------------------------------------


def test_confident_handwriting_is_checked_with_its_place_on_the_page(client, session) -> None:
    reader = FakeRecognizer(
        [
            RecognisedLine("3x = 9", 0.97, 0.20, 0.24),
            RecognisedLine("x = 3", 0.95, 0.26, 0.30),
            RecognisedLine("y = 4", 0.93, 0.32, 0.36),
        ]
    )
    use(client, reader)
    snap = snapshot_of(client, session, [pen("mk_1", 300), pen("mk_2", 400), pen("mk_3", 480)])
    response = analyse(client, session, source="handwriting", snapshot_id=snap)
    assert response.status_code == 201, response.text
    result = response.json()
    assert result["status"] == "analysed"
    assert reader.calls == [{"bytes": 72, "variables": ["x", "y"], "band": (0.06, 0.44)}]
    assert [s["verdict"] for s in result["steps"]] == ["correct", "correct", "incorrect"]
    wrong = result["steps"][2]
    assert wrong["location"] == {"line": 3, "page": 2, "region": {"top": 0.32, "bottom": 0.36}}
    assert wrong["recognition_confidence"] == 0.93
    assert result["first_divergence"] == 2
    assert [line["origin"] for line in result["recognized_lines"]] == ["handwriting"] * 3

    snapshots = client.get(
        f"{URL}/sessions/{session['session_id']}/snapshots", params={"student_id": STUDENT}
    ).json()["snapshots"]
    assert snapshots[0]["status"] == "analysed"


def test_uncertain_handwriting_asks_for_confirmation_instead_of_marking(client, session) -> None:
    reader = FakeRecognizer(
        [
            RecognisedLine("3x = 9", 0.96, 0.20, 0.24),
            RecognisedLine("x = 8", 0.55, 0.26, 0.30),  # smudged: maybe 3, maybe 8
            RecognisedLine("y = ?1", 0.97, 0.32, 0.36),  # confident, but not a readable step
        ]
    )
    use(client, reader)
    snap = snapshot_of(client, session, [pen("mk_1", 300)])
    result = analyse(client, session, source="handwriting", snapshot_id=snap).json()
    assert result["status"] == "needs_confirmation"
    assert result["steps"] == []
    assert result["first_divergence"] is None
    assert [line["needs_confirmation"] for line in result["recognized_lines"]] == [
        False,
        True,
        True,
    ]
    assert "Nothing has been marked" in result["summary"]

    # The student corrects the reading; the reader isn't called again.
    confirmed = [
        {"text": line["text"], "region": line["region"]} for line in result["recognized_lines"]
    ]
    confirmed[1]["text"], confirmed[2]["text"] = "x = 3", "y = 1"
    again = analyse(
        client, session, source="handwriting", snapshot_id=snap, confirmed_lines=confirmed
    ).json()
    assert len(reader.calls) == 1
    assert again["status"] == "analysed"
    assert [s["verdict"] for s in again["steps"]] == ["correct"] * 3
    assert all(s["recognition_confidence"] is None for s in again["steps"])
    assert again["steps"][1]["location"]["region"] == {"top": 0.26, "bottom": 0.3}
    assert again["final_answer_reached"] is True


def test_pen_working_without_a_reader_is_not_guessed(client, session) -> None:
    use(client, None)
    snap = snapshot_of(client, session, [pen("mk_1", 300), note("mk_n", 350, "x = 3")])
    result = analyse(client, session, source="handwriting", snapshot_id=snap).json()
    assert result["status"] == "recognition_unavailable"
    assert result["steps"] == []
    assert "Type the steps" in result["summary"]


def test_typed_notes_on_the_page_are_checked_without_a_reader(client, session) -> None:
    use(client, None)
    marks = [
        note("mk_b", 420, "x = 3"),
        note("mk_a", 300, "3x = 9"),
        note("mk_far", 1200, "x = 99"),  # below the question's band: Q3's space
    ]
    snap = snapshot_of(client, session, marks)
    result = analyse(client, session, source="handwriting", snapshot_id=snap).json()
    assert result["status"] == "analysed"
    assert [s["text"] for s in result["steps"]] == ["3x = 9", "x = 3"]
    assert [line["origin"] for line in result["recognized_lines"]] == ["note", "note"]
    assert result["steps"][0]["recognition_confidence"] is None


def test_reader_failure_is_a_503_with_the_reason(client, session) -> None:
    use(client, FakeRecognizer(error=ProviderError("rate_limited", "Slow down.", 20)))
    snap = snapshot_of(client, session, [pen("mk_1", 300)])
    response = analyse(client, session, source="handwriting", snapshot_id=snap)
    assert response.status_code == 503
    assert response.json()["error"]["details"]["reason"] == "rate_limited"


def test_handwriting_needs_an_image_to_read(client, session) -> None:
    use(client, FakeRecognizer([RecognisedLine("x = 3", 0.99)]))
    snap = snapshot_of(client, session, [pen("mk_1", 300)], image=False)
    result = analyse(client, session, source="handwriting", snapshot_id=snap).json()
    assert result["status"] == "recognition_unavailable"


# --- Access and validation ---------------------------------------------------------------------


def test_analyses_are_listed_per_question(client, session) -> None:
    type_answer(client, session, "x = 3")
    analyse(client, session)
    client.post(
        f"{URL}/sessions/{session['session_id']}/analyses",
        json={"student_id": STUDENT, "paper_question_id": Q2, "source": "typed"},
    )
    listed = client.get(
        f"{URL}/sessions/{session['session_id']}/analyses",
        params={"student_id": STUDENT, "paper_question_id": Q1},
    ).json()["analyses"]
    assert [a["paper_question_id"] for a in listed] == [Q1]
    everything = client.get(
        f"{URL}/sessions/{session['session_id']}/analyses", params={"student_id": STUDENT}
    ).json()["analyses"]
    assert len(everything) == 2


def test_other_students_cannot_analyse_or_list(client, session) -> None:
    other = analyse(client, session, student_id="stu_demo_sara")
    assert other.status_code == 404
    listed = client.get(
        f"{URL}/sessions/{session['session_id']}/analyses", params={"student_id": "stu_demo_sara"}
    )
    assert listed.status_code == 404


def test_question_must_be_on_the_paper(client, session) -> None:
    response = analyse(client, session, paper_question_id="pq_sle_exam_style_b_01")
    assert response.status_code == 422


def test_snapshot_for_another_question_is_rejected(client, session) -> None:
    use(client, None)
    snap = snapshot_of(client, session, [note("mk_a", 300, "x = 3")], question=Q2)
    response = analyse(client, session, source="handwriting", snapshot_id=snap)
    assert response.status_code == 422


def test_unknown_snapshot_is_not_found(client, session) -> None:
    response = analyse(client, session, source="handwriting", snapshot_id="snap_missing")
    assert response.status_code == 404


@pytest.mark.parametrize(
    "body",
    [
        {"source": "handwriting"},  # no snapshot
        {"source": "typed", "snapshot_id": "snap_x"},
        {"source": "typed", "confirmed_lines": [{"text": "x = 3"}]},
        {"source": "scanned"},
    ],
)
def test_malformed_requests_are_validation_errors(client, session, body) -> None:
    assert analyse(client, session, **body).status_code == 422


# --- Recogniser adapter --------------------------------------------------------------------------


def test_reader_output_is_cleaned_and_clamped() -> None:
    lines = parse_lines(
        {
            "lines": [
                {"text": "  3x  =  9 ", "confidence": 1.4, "top": 0.2, "bottom": 0.25},
                {"text": "", "confidence": 0.9, "top": 0.3, "bottom": 0.35},
                {"text": "x = 3", "confidence": "high", "top": 0.5, "bottom": 0.4},
                "junk",
            ]
        }
    )
    assert lines == [
        RecognisedLine("3x = 9", 1.0, 0.2, 0.25),
        RecognisedLine("x = 3", 0.0, None, None),  # unreadable confidence → must confirm
    ]
    with pytest.raises(ProviderError):
        parse_lines({"text": "no lines"})


def test_reader_is_off_unless_a_vision_model_is_configured(settings) -> None:
    assert build_recognizer(settings) is None
    configured = settings.model_copy(
        update={"llm_provider": "groq", "llm_api_key": "test-key", "vision_model": "vision-x"}
    )
    reader = build_recognizer(configured)
    assert reader is not None and reader.model == "vision-x"
    no_model = configured.model_copy(update={"vision_model": ""})
    assert build_recognizer(no_model) is None

"""E01 — past-paper workspace: permitted papers, question map, PDF, sessions and the licensing gate.

Every test uses a temporary database and upload directory. Normal path: a student opens the
seeded original paper, navigates, answers, leaves and resumes with the same answers. Failure
paths: blocked (unpermitted) papers, bad pages, stale saves, damaged or unlicensed uploads.
"""

import json

import pytest
from fastapi.testclient import TestClient

from app.contracts.papers import PaperSource
from app.db.seed import SEED_DIR
from app.domains.papers import licensing
from app.domains.papers.seed import SeedPaper, load_seed_papers
from app.domains.papers.service import SEED_FILES_DIR
from tests.library_files import encrypted_pdf, make_pdf

URL = "/api/v1/papers"
STUDENT = "stu_demo_ali"
TEACHER = "tch_demo_khan"
PDF_PAPER = "paper_sle_practice_set_a"
STRUCTURED = "paper_sle_exam_style_b"
BLOCKED = "paper_board_past_paper_pending"


def start(client: TestClient, paper_id: str = PDF_PAPER, student_id: str = STUDENT):
    return client.post(f"{URL}/{paper_id}/sessions", json={"student_id": student_id})


def save(client: TestClient, session: dict, **changes):
    body = {
        "student_id": session["student_id"],
        "version": session["version"],
        "current_page": session["current_page"],
        "zoom": session["zoom"],
        **changes,
    }
    return client.put(f"{URL}/sessions/{session['session_id']}", json=body)


def metadata(**overrides) -> str:
    value = {
        "title": "Simultaneous equations",
        "series": "Teacher set C",
        "subject_id": "subj_cambridge_igcse_mathematics",
        "topic_ids": ["topic_simultaneous_linear_equations"],
        "source": {"kind": "original", "attribution": "Mr Khan"},
        "questions": [
            {"number": "1", "page": 1, "marks": 3, "question_id": "q_sle_001"},
            {"number": "2", "page": 2, "marks": 4},
        ],
        **overrides,
    }
    return json.dumps(value)


def upload(client: TestClient, content: bytes | None = None, name="paper.pdf", **overrides):
    return client.post(
        URL,
        data={"teacher_id": TEACHER, "metadata": metadata(**overrides)},
        files={"file": (name, content or make_pdf(["Q1", "Q2"]), "application/pdf")},
    )


# --- Listing and opening -------------------------------------------------------------------


def test_list_shows_only_published_papers_with_source(client: TestClient) -> None:
    papers = client.get(URL).json()["papers"]
    ids = {p["paper_id"] for p in papers}
    assert ids == {PDF_PAPER, STRUCTURED}  # the unpermitted draft is not listed
    pdf = next(p for p in papers if p["paper_id"] == PDF_PAPER)
    assert pdf["format"] == "pdf" and pdf["page_count"] == 3
    assert pdf["question_count"] == 3 and pdf["total_marks"] == 10
    assert pdf["source"]["kind"] == "original"
    assert pdf["progress"] is None


def test_paper_detail_has_question_map_linked_to_curriculum(client: TestClient) -> None:
    paper = client.get(f"{URL}/{PDF_PAPER}").json()
    numbers = [(q["number"], q["page"], q["question_id"]) for q in paper["questions"]]
    assert numbers == [("1", 2, "q_sle_001"), ("2", 2, "q_sle_002"), ("3", 3, "q_sle_003")]
    first = paper["questions"][0]
    assert first["region"] == {"top": 0.06, "bottom": 0.44}
    assert first["topic_id"] == "topic_simultaneous_linear_equations"
    assert "2x + y = 7" in first["prompt"]
    assert paper["instructions"]
    # Never leaks the server-side answer or the storage path.
    text = json.dumps(paper)
    assert "final_answer" not in text and "reference_steps" not in text and "storage" not in text


def test_structured_paper_builds_pages_from_questions(client: TestClient) -> None:
    paper = client.get(f"{URL}/{STRUCTURED}").json()
    assert paper["format"] == "structured" and paper["page_count"] == 2
    assert all(q["prompt"] for q in paper["questions"])
    assert [q["page"] for q in paper["questions"]] == [1, 1, 2]
    response = client.get(f"{URL}/{STRUCTURED}/file")
    assert response.status_code == 409


def test_pdf_file_is_served_inline(client: TestClient) -> None:
    response = client.get(f"{URL}/{PDF_PAPER}/file")
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["content-disposition"].startswith("inline")
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.content.startswith(b"%PDF-")


def test_unpermitted_paper_is_refused_everywhere(client: TestClient) -> None:
    for response in (
        client.get(f"{URL}/{BLOCKED}"),
        client.get(f"{URL}/{BLOCKED}/file"),
        start(client, BLOCKED),
    ):
        assert response.status_code == 403
        error = response.json()["error"]
        assert error["code"] == "forbidden"
        assert error["details"]["reason"] == "paper_not_permitted"


def test_missing_paper_is_404(client: TestClient) -> None:
    assert client.get(f"{URL}/paper_does_not_exist").status_code == 404
    assert client.get(f"{URL}/not-a-paper-id").status_code == 422


# --- Sessions: navigate, answer, leave, return -------------------------------------------------


def test_student_returns_to_saved_page_and_answers(client: TestClient) -> None:
    created = start(client)
    assert created.status_code == 201
    session = created.json()
    assert (session["current_page"], session["zoom"], session["version"]) == (1, 100, 1)

    q1 = client.get(f"{URL}/{PDF_PAPER}").json()["questions"][0]["paper_question_id"]
    saved = save(
        client,
        session,
        current_page=2,
        zoom=150,
        save_page=2,
        answers=[{"paper_question_id": q1, "text": "x = 3, y = 1"}],
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["version"] == 2

    resumed = start(client)  # the student comes back later
    assert resumed.status_code == 200
    body = resumed.json()
    assert body["session_id"] == session["session_id"]
    assert (body["current_page"], body["zoom"], body["saved_pages"]) == (2, 150, [2])
    assert [(a["paper_question_id"], a["text"]) for a in body["answers"]] == [(q1, "x = 3, y = 1")]

    listed = client.get(URL, params={"student_id": STUDENT}).json()["papers"]
    progress = next(p for p in listed if p["paper_id"] == PDF_PAPER)["progress"]
    assert progress["answered_count"] == 1 and progress["current_page"] == 2

    fetched = client.get(f"{URL}/sessions/{session['session_id']}", params={"student_id": STUDENT})
    assert fetched.json()["version"] == 2


def test_clearing_an_answer_removes_it(client: TestClient) -> None:
    session = start(client).json()
    q1 = client.get(f"{URL}/{PDF_PAPER}").json()["questions"][0]["paper_question_id"]
    session = save(client, session, answers=[{"paper_question_id": q1, "text": "x = 3"}]).json()
    session = save(client, session, answers=[{"paper_question_id": q1, "text": "  "}]).json()
    assert session["answers"] == []


def test_stale_save_from_another_tab_is_rejected(client: TestClient) -> None:
    first_tab = start(client).json()
    assert save(client, first_tab, current_page=2).status_code == 200
    stale = save(client, first_tab, current_page=3)  # still based on version 1
    assert stale.status_code == 409
    assert stale.json()["error"]["details"] == {"reason": "stale_version", "current_version": 2}


@pytest.mark.parametrize(
    ("changes", "field"),
    [
        ({"current_page": 4}, "current_page"),
        ({"save_page": 9}, "save_page"),
        ({"answers": [{"paper_question_id": "pq_other_paper_01", "text": "x"}]}, "answers"),
    ],
)
def test_save_rejects_pages_and_questions_not_on_the_paper(client, changes, field) -> None:
    response = save(client, start(client).json(), **changes)
    assert response.status_code == 422
    assert response.json()["error"]["details"]["errors"][0]["loc"] == ["body", field]


def test_zoom_outside_limits_is_a_validation_error(client: TestClient) -> None:
    assert save(client, start(client).json(), zoom=900).status_code == 422


def test_sessions_are_private_to_their_student(client: TestClient) -> None:
    session = start(client).json()
    other = client.get(
        f"{URL}/sessions/{session['session_id']}", params={"student_id": "stu_demo_sara"}
    )
    assert other.status_code == 404
    hijack = save(client, {**session, "student_id": "stu_demo_sara"})
    assert hijack.status_code == 404


def test_unknown_student_cannot_start(client: TestClient) -> None:
    response = start(client, student_id="stu_nobody")
    assert response.status_code == 422


# --- Teacher upload and the licensing gate ---------------------------------------------------


def test_uploaded_original_paper_is_a_draft_until_published(client: TestClient) -> None:
    created = upload(client)
    assert created.status_code == 201, created.text
    paper = created.json()
    assert paper["status"] == "draft" and paper["page_count"] == 2
    paper_id = paper["paper_id"]

    assert client.get(f"{URL}/{paper_id}").status_code == 403  # students can't see drafts
    owner_view = client.get(f"{URL}/{paper_id}", params={"teacher_id": TEACHER})
    assert owner_view.status_code == 200
    assert paper_id not in {p["paper_id"] for p in client.get(URL).json()["papers"]}

    published = client.post(f"{URL}/{paper_id}/publish", json={"teacher_id": TEACHER})
    assert published.status_code == 200 and published.json()["status"] == "published"
    assert client.get(f"{URL}/{paper_id}/file").content.startswith(b"%PDF-")
    assert start(client, paper_id).status_code == 201


def test_licensed_paper_without_permission_cannot_be_published(client: TestClient) -> None:
    source = {"kind": "licensed", "attribution": "Exam board", "license": "School licence"}
    paper_id = upload(client, source=source).json()["paper_id"]
    refused = client.post(f"{URL}/{paper_id}/publish", json={"teacher_id": TEACHER})
    assert refused.status_code == 403
    details = refused.json()["error"]["details"]
    assert details["reason"] == "paper_not_permitted"
    assert any("permission" in p for p in details["problems"])
    assert client.get(f"{URL}/{paper_id}").status_code == 403


def test_licensed_paper_with_recorded_permission_can_be_published(client: TestClient) -> None:
    source = {
        "kind": "permitted",
        "attribution": "Exam board",
        "license": "Written permission for classroom use",
        "permission_reference": "Email from the board, 2026-10-02 (docs/permissions/)",
    }
    paper_id = upload(client, source=source).json()["paper_id"]
    response = client.post(f"{URL}/{paper_id}/publish", json={"teacher_id": TEACHER})
    assert response.status_code == 200


def test_another_teacher_cannot_publish_or_open_a_draft(client: TestClient) -> None:
    paper_id = upload(client).json()["paper_id"]
    other = client.post(f"{URL}/{paper_id}/publish", json={"teacher_id": "tch_other"})
    assert other.status_code == 404
    assert client.get(f"{URL}/{paper_id}", params={"teacher_id": "tch_other"}).status_code == 403


@pytest.mark.parametrize(
    ("content", "name", "error_type"),
    [
        (b"%PDF-1.4\nthis is not really a pdf", "paper.pdf", "invalid_pdf"),
        (b"just text", "paper.pdf", "invalid_signature"),
        (b"", "paper.pdf", "empty_file"),
        (None, "paper.docx", "unsupported_file_type"),
    ],
)
def test_upload_rejects_bad_files(client, content, name, error_type) -> None:
    response = upload(client, content if content is not None else b"x", name=name)
    if content == b"":
        response = client.post(
            URL,
            data={"teacher_id": TEACHER, "metadata": metadata()},
            files={"file": (name, b"", "application/pdf")},
        )
    assert response.status_code == 422, response.text
    assert response.json()["error"]["details"]["errors"][0]["type"] == error_type


def test_upload_rejects_password_protected_pdf(client: TestClient) -> None:
    response = upload(client, encrypted_pdf(["Q1"], "secret"))
    assert response.status_code == 422


def test_upload_rejects_question_past_the_last_page(client: TestClient) -> None:
    questions = [{"number": "1", "page": 5, "marks": 3}]
    response = upload(client, questions=questions)
    assert response.status_code == 422
    assert "page 5" in response.json()["error"]["message"]


def test_upload_rejects_bad_metadata(client: TestClient) -> None:
    response = client.post(
        URL,
        data={"teacher_id": TEACHER, "metadata": "{not json"},
        files={"file": ("paper.pdf", make_pdf(["Q1"]), "application/pdf")},
    )
    assert response.status_code == 422
    assert response.json()["error"]["details"]["errors"][0]["loc"] == ["body", "metadata"]


def test_failed_upload_leaves_no_file(client: TestClient, settings) -> None:
    upload(client, questions=[{"number": "1", "page": 9, "marks": 1}])
    papers_dir = settings.resolved_file_storage_dir / "papers"
    assert not papers_dir.exists() or not any(papers_dir.iterdir())


# --- Licensing rules and seed ----------------------------------------------------------------


def test_licensing_rules() -> None:
    assert licensing.publication_problems(PaperSource(kind="original", attribution="Team")) == []
    licensed = PaperSource(kind="licensed", attribution="Board", license="CC BY 4.0")
    assert len(licensing.publication_problems(licensed)) == 1
    permitted = PaperSource(kind="permitted", attribution="Board")
    assert len(licensing.publication_problems(permitted)) == 2


def test_seed_refuses_a_published_paper_without_permission() -> None:
    seed = load_seed_papers(SEED_DIR)
    blocked = next(p for p in seed.papers if p.paper_id == BLOCKED).model_dump()
    with pytest.raises(ValueError, match="licensing gate"):
        SeedPaper.model_validate({**blocked, "status": "published"})


def test_seed_pdf_is_committed_and_matches_its_generator() -> None:
    from app.scripts.make_sample_paper import build_pages, build_pdf

    stored = (SEED_FILES_DIR / "sle-practice-set-a.pdf").read_bytes()
    assert stored == build_pdf(build_pages())

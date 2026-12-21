"""C02 connected evidence: lesson evidence and student evidence joined on concept IDs."""

from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from app.contracts.learning import ClassConceptEvidence
from app.contracts.teacher import (
    CoveredTopic,
    EvidenceRef,
    LessonSummary,
    TeachingFeedback,
    TeachingObservation,
)
from app.db.models import RecordingRow, UserRow

API = "/api/v1"
CLASS = "cls_demo_grade10"
TEACHER = "tch_demo_khan"
SLE = "topic_simultaneous_linear_equations"
ELIM = "concept_sle_elimination"
SCALING = "concept_sle_scaling"
PRE = "concept_leq_inverse_operations"
NOW = datetime(2026, 11, 20, 9, 0, tzinfo=UTC)


def ref(rec: str, segment: int) -> EvidenceRef:
    return EvidenceRef(
        recording_id=rec,
        segment_id=f"seg_{rec}_{segment:04d}",
        start_ms=segment * 1000,
        end_ms=segment * 1000 + 900,
        quote=None,
    )


def add_recording(
    client: TestClient,
    rec: str,
    covered: list[tuple[str, str | None, int]],
    observations: list[tuple[str, list[int]]] = (),
    *,
    topic_id: str | None = SLE,
    status: str = "ready",
    class_id: str = CLASS,
) -> None:
    """A processed recording: `covered` is (label, concept_id, segment); observations cite
    segments by number."""
    summary = LessonSummary(
        recording_id=rec,
        summary="Lesson summary.",
        key_points=[],
        topics_covered=[
            CoveredTopic(label=label, concept_id=cid, evidence=[ref(rec, seg)])
            for label, cid, seg in covered
        ],
        created_at=NOW,
    )
    feedback = TeachingFeedback(
        recording_id=rec,
        observations=[
            TeachingObservation(
                observation_id=f"obs_{rec}_{i}",
                kind="observation",
                category="examples",
                text=text,
                evidence=[ref(rec, s) for s in segments],
            )
            for i, (text, segments) in enumerate(observations)
        ],
        disclaimer="Evidence-based observations only.",
        created_at=NOW,
    )
    with client.app.state.session_factory() as db:
        db.add(
            RecordingRow(
                id=rec,
                teacher_id=TEACHER,
                class_id=class_id,
                topic_id=topic_id,
                title=f"Lesson {rec}",
                original_filename="lesson.mp3",
                content_type="audio/mpeg",
                size_bytes=1,
                storage_path=f"{rec}.mp3",
                status=status,
                summary=summary.model_dump(mode="json"),
                feedback=feedback.model_dump(mode="json"),
            )
        )
        db.commit()


def practice(client: TestClient, student: str, question_id: str, *steps: str) -> None:
    r = client.post(
        f"{API}/practice/attempts", json={"student_id": student, "question_id": question_id}
    )
    attempt_id = r.json()["attempt_id"]
    for index, expression in enumerate(steps):
        r = client.post(
            f"{API}/practice/attempts/{attempt_id}/steps",
            json={"step_index": index, "expression": expression},
        )
        assert r.status_code == 200, r.text


def evidence(client: TestClient, teacher: str = TEACHER, topic: str = SLE) -> ClassConceptEvidence:
    r = client.get(
        f"{API}/classes/{CLASS}/topics/{topic}/concept-evidence", params={"teacher_id": teacher}
    )
    assert r.status_code == 200, r.text
    return ClassConceptEvidence.model_validate(r.json())


def concept(result: ClassConceptEvidence, concept_id: str):
    return next(c for c in result.concepts if c.concept.concept_id == concept_id)


def test_empty_class_topic_keeps_curriculum_source(client: TestClient) -> None:
    result = evidence(client)
    assert result.curriculum.board.board_id == "board_cambridge"
    assert result.curriculum.qualification.qualification_id == "qual_cambridge_igcse"
    assert result.curriculum.subject.syllabus_code == "0580"
    assert "syllabus_version" in result.curriculum.subject.model_fields_set
    assert [c.concept.concept_id for c in result.concepts][-1] == PRE
    assert concept(result, PRE).is_prerequisite is True
    assert all(c.coverage == "no_evidence" for c in result.concepts)
    assert {s.student_id for s in concept(result, ELIM).students} == {
        "stu_demo_ali",
        "stu_demo_hamza",
        "stu_demo_sara",
    }
    assert result.recordings_considered == [] and result.mastery_model_version == "a04-bkt-v1"


def test_lesson_and_student_evidence_meet_on_the_concept(client: TestClient) -> None:
    add_recording(
        client,
        "rec_aaaa000000000001",
        covered=[("Adding equations to eliminate y", ELIM, 3)],
        observations=[("One worked example of elimination.", [3, 9])],
    )
    practice(client, "stu_demo_ali", "q_sle_001", "3x + 2y = 9")  # sign error (elimination)
    practice(client, "stu_demo_sara", "q_sle_002", "4x + 4y = 4")  # inconsistent op (elimination)

    result = evidence(client)
    link = concept(result, ELIM)
    assert link.coverage == "taught_students_struggling"
    sources = [(e.source, e.text) for e in link.lesson_evidence]
    assert sources == [
        ("lesson_summary", "Adding equations to eliminate y"),
        ("teaching_feedback", "One worked example of elimination."),  # via shared segment 3
    ]
    assert link.lesson_evidence[0].evidence[0].segment_id == "seg_rec_aaaa000000000001_0003"
    assert {(m.misconception_id, tuple(m.affected_student_ids)) for m in link.misconceptions} == {
        ("misc_sle_sign_error_negative_term", ("stu_demo_ali",)),
        ("misc_sle_inconsistent_operation", ("stu_demo_sara",)),
    }
    assert link.misconceptions[0].example is not None
    assert concept(result, SCALING).coverage == "no_evidence"
    assert result.recordings_considered == ["rec_aaaa000000000001"]


def test_feedback_without_a_shared_segment_is_not_linked(client: TestClient) -> None:
    add_recording(
        client,
        "rec_aaaa000000000002",
        covered=[("Elimination", ELIM, 3)],
        observations=[("Pacing was quick in the introduction.", [40])],
    )
    assert [e.source for e in concept(evidence(client), ELIM).lesson_evidence] == ["lesson_summary"]


def test_struggle_without_lesson_evidence_is_flagged(client: TestClient) -> None:
    practice(client, "stu_demo_ali", "q_sle_003", "9x - 3y = 3")  # partial scaling
    assert concept(evidence(client), SCALING).coverage == "struggling_without_lesson_evidence"


def test_taught_without_struggle(client: TestClient) -> None:
    add_recording(client, "rec_aaaa000000000003", covered=[("Scaling an equation", SCALING, 1)])
    assert concept(evidence(client), SCALING).coverage == "taught"


def test_prerequisite_mistakes_land_on_the_prerequisite_concept(client: TestClient) -> None:
    practice(client, "stu_demo_ali", "q_sle_001", "3x = 9", "x = 3", "3 - y = 2", "-y = 2 + 3")
    pre = concept(evidence(client), PRE)
    assert [m.misconception_id for m in pre.misconceptions] == [
        "misc_leq_term_moved_without_sign_change"
    ]
    assert pre.coverage == "struggling_without_lesson_evidence"


def test_hint_requests_are_counted_per_misconception(client: TestClient) -> None:
    r = client.post(
        f"{API}/practice/attempts", json={"student_id": "stu_demo_ali", "question_id": "q_sle_001"}
    )
    attempt_id = r.json()["attempt_id"]
    step = client.post(
        f"{API}/practice/attempts/{attempt_id}/steps",
        json={"step_index": 0, "expression": "3x + 2y = 9"},
    ).json()
    for _ in range(2):
        r = client.post(
            f"{API}/practice/attempts/{attempt_id}/hints", json={"step_id": step["step_id"]}
        )
        assert r.status_code == 200, r.text
    [m] = concept(evidence(client), ELIM).misconceptions
    assert (m.occurrences, m.hint_requests) == (1, 2)


def test_student_mastery_is_included_per_concept(client: TestClient) -> None:
    practice(client, "stu_demo_ali", "q_sle_001", "3x + 2y = 9")
    students = {s.student_id: s for s in concept(evidence(client), ELIM).students}
    assert students["stu_demo_ali"].evidence_count == 1
    assert students["stu_demo_ali"].status == "uncertain"
    assert students["stu_demo_sara"].status == "not_assessed"


def test_recordings_for_prerequisite_topics_are_considered(client: TestClient) -> None:
    add_recording(
        client,
        "rec_aaaa000000000004",
        covered=[("Inverse operations", PRE, 2)],
        topic_id="topic_linear_equations_one_unknown",
    )
    assert concept(evidence(client), PRE).coverage == "taught"


def test_unready_and_unlinked_recordings(client: TestClient) -> None:
    add_recording(
        client, "rec_aaaa000000000005", covered=[("Elimination", ELIM, 1)], status="summarizing"
    )
    add_recording(client, "rec_aaaa000000000006", covered=[("Binary search", None, 1)])
    result = evidence(client)
    assert result.recordings_considered == ["rec_aaaa000000000006"]
    assert result.recordings_without_concept_links == ["rec_aaaa000000000006"]
    assert all(not c.lesson_evidence for c in result.concepts)


def test_only_the_class_teacher_may_read(client: TestClient) -> None:
    with client.app.state.session_factory() as db:
        db.add(UserRow(id="tch_other", role="teacher", display_name="Other"))
        db.commit()
    r = client.get(
        f"{API}/classes/{CLASS}/topics/{SLE}/concept-evidence", params={"teacher_id": "tch_other"}
    )
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "forbidden"


@pytest.mark.parametrize(
    ("path", "params", "status"),
    [
        (f"/classes/{CLASS}/topics/{SLE}/concept-evidence", {}, 422),  # teacher_id required
        (f"/classes/{CLASS}/topics/{SLE}/concept-evidence", {"teacher_id": "tch_nobody"}, 404),
        (f"/classes/{CLASS}/topics/{SLE}/concept-evidence", {"teacher_id": "stu_demo_ali"}, 422),
        (f"/classes/cls_missing/topics/{SLE}/concept-evidence", {"teacher_id": TEACHER}, 404),
        (f"/classes/{CLASS}/topics/topic_missing/concept-evidence", {"teacher_id": TEACHER}, 404),
    ],
)
def test_bad_requests(client: TestClient, path: str, params: dict, status: int) -> None:
    assert client.get(f"{API}{path}", params=params).status_code == status


def test_an_unreadable_recording_is_skipped_not_fatal(client: TestClient) -> None:
    add_recording(client, "rec_aaaa000000000007", covered=[("Elimination", ELIM, 1)])
    add_recording(client, "rec_aaaa000000000008", covered=[("Scaling", SCALING, 1)])
    with client.app.state.session_factory() as db:
        db.get(RecordingRow, "rec_aaaa000000000008").summary = {"unexpected": "shape"}
        db.commit()
    result = evidence(client)
    assert concept(result, ELIM).coverage == "taught"
    assert result.recordings_without_concept_links == ["rec_aaaa000000000008"]

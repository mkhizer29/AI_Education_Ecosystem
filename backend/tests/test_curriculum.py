from fastapi.testclient import TestClient

from app.contracts.curriculum import CurriculumCatalog, Lesson, Question, QuestionList, TopicDetail
from app.contracts.learning import DemoIdentities

TOPIC = "topic_simultaneous_linear_equations"
PREREQUISITE_TOPIC = "topic_linear_equations_one_unknown"


def test_catalog_contains_seeded_topic(client: TestClient) -> None:
    catalog = CurriculumCatalog.model_validate(client.get("/api/v1/curriculum/catalog").json())
    topics = [
        t.topic_id
        for b in catalog.boards
        for q in b.qualifications
        for s in q.subjects
        for t in s.topics
    ]
    assert {TOPIC, PREREQUISITE_TOPIC} <= set(topics) and len(topics) == len(set(topics))


def test_topic_concepts_carry_prerequisites(client: TestClient) -> None:
    detail = client.get(f"/api/v1/curriculum/topics/{TOPIC}").json()
    prerequisites = {c["concept_id"]: c["prerequisite_concept_ids"] for c in detail["concepts"]}
    assert prerequisites["concept_sle_back_substitution"] == [
        "concept_leq_inverse_operations",
        "concept_sle_elimination",
    ]
    assert prerequisites["concept_sle_elimination"] == ["concept_leq_inverse_operations"]


def test_topic_detail(client: TestClient) -> None:
    response = client.get(f"/api/v1/curriculum/topics/{TOPIC}")
    assert response.status_code == 200
    topic = TopicDetail.model_validate(response.json())
    assert topic.board.board_id == "board_cambridge"
    assert len(topic.objectives) == 3
    assert {m.misconception_id for m in topic.misconceptions} >= {
        "misc_sle_sign_error_negative_term"
    }
    assert topic.lessons[0].lesson_id == "lesson_sle_elimination_intro"


def test_questions_are_student_safe(client: TestClient) -> None:
    response = client.get(f"/api/v1/curriculum/topics/{TOPIC}/questions")
    questions = QuestionList.model_validate(response.json()).questions
    assert [q.question_id for q in questions] == ["q_sle_001", "q_sle_002", "q_sle_003"]
    raw = client.get("/api/v1/curriculum/questions/q_sle_001").json()
    Question.model_validate(raw)
    assert "reference" not in raw and "final_answer" not in str(raw)


def test_lesson(client: TestClient) -> None:
    lesson = Lesson.model_validate(
        client.get("/api/v1/curriculum/lessons/lesson_sle_elimination_intro").json()
    )
    assert lesson.worked_examples[0].steps[-1].expression == "y = 3"


def test_missing_topic_returns_404_envelope(client: TestClient) -> None:
    response = client.get("/api/v1/curriculum/topics/topic_does_not_exist")
    assert response.status_code == 404
    assert response.json()["error"] == {
        "code": "not_found",
        "message": "Topic 'topic_does_not_exist' was not found.",
        "details": {"id": "topic_does_not_exist"},
    }


def test_malformed_id_returns_validation_error(client: TestClient) -> None:
    response = client.get("/api/v1/curriculum/topics/Not-A-Valid-Id")
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


def test_dev_identities(client: TestClient) -> None:
    identities = DemoIdentities.model_validate(client.get("/api/v1/dev/identities").json())
    assert [t.user_id for t in identities.teachers] == ["tch_demo_khan"]
    assert len(identities.students) == 3
    assert identities.classes[0].class_id == "cls_demo_grade10"
    assert len(identities.classes[0].students) == 3

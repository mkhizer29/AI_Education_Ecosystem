"""Curriculum endpoints — implemented (read-only over seeded data). Owner: Kabeer (P12)."""

from fastapi import APIRouter

from app.api.deps import DbSession
from app.contracts.common import LessonId, QuestionId, TopicId
from app.contracts.curriculum import CurriculumCatalog, Lesson, Question, QuestionList, TopicDetail
from app.domains.learning import curriculum_service as service

router = APIRouter(prefix="/curriculum", tags=["curriculum"])


@router.get("/catalog", response_model=CurriculumCatalog, summary="Board -> topic tree")
def get_catalog(db: DbSession) -> CurriculumCatalog:
    return service.get_catalog(db)


@router.get("/topics/{topic_id}", response_model=TopicDetail, summary="Topic with objectives")
def get_topic(topic_id: TopicId, db: DbSession) -> TopicDetail:
    return service.get_topic(db, topic_id)


@router.get(
    "/topics/{topic_id}/questions",
    response_model=QuestionList,
    summary="Practice questions for a topic (student-safe)",
)
def list_topic_questions(topic_id: TopicId, db: DbSession) -> QuestionList:
    return service.list_topic_questions(db, topic_id)


@router.get("/lessons/{lesson_id}", response_model=Lesson, summary="Lesson outline and examples")
def get_lesson(lesson_id: LessonId, db: DbSession) -> Lesson:
    return service.get_lesson(db, lesson_id)


@router.get(
    "/questions/{question_id}",
    response_model=Question,
    summary="One practice question (student-safe: no answer or reference steps)",
)
def get_question(question_id: QuestionId, db: DbSession) -> Question:
    return service.get_question(db, question_id)

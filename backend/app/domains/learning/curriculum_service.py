"""Read-only curriculum queries that map database rows to contract models."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.contracts.curriculum import (
    Board,
    BoardNode,
    Concept,
    ContentSource,
    CurriculumCatalog,
    LearningObjective,
    Lesson,
    LessonRef,
    Misconception,
    Qualification,
    QualificationNode,
    Question,
    QuestionList,
    QuestionReference,
    QuestionWithReference,
    Subject,
    SubjectNode,
    TopicDetail,
    TopicSummary,
    WorkedExample,
)
from app.core.errors import not_found
from app.db.models import (
    BoardRow,
    ConceptPrerequisiteRow,
    ConceptRow,
    LearningObjectiveRow,
    LessonRow,
    MisconceptionRow,
    QualificationRow,
    QuestionRow,
    SubjectRow,
    TopicRow,
)


def _board(r: BoardRow) -> Board:
    return Board(board_id=r.id, name=r.name, short_name=r.short_name)


def _qualification(r: QualificationRow) -> Qualification:
    return Qualification(qualification_id=r.id, board_id=r.board_id, name=r.name)


def _subject(r: SubjectRow) -> Subject:
    return Subject(
        subject_id=r.id,
        qualification_id=r.qualification_id,
        name=r.name,
        syllabus_code=r.syllabus_code,
        syllabus_version=r.syllabus_version,
    )


def _topic(r: TopicRow) -> TopicSummary:
    return TopicSummary(
        topic_id=r.id, subject_id=r.subject_id, name=r.name, description=r.description
    )


def _question(r: QuestionRow) -> Question:
    return Question(
        question_id=r.id,
        topic_id=r.topic_id,
        objective_ids=r.objective_ids,
        concept_ids=r.concept_ids,
        title=r.title,
        prompt=r.prompt,
        prompt_latex=r.prompt_latex,
        answer_variables=r.answer_variables,
        marks=r.marks,
        difficulty=r.difficulty,
        source=ContentSource.model_validate(r.source),
    )


def get_catalog(db: Session) -> CurriculumCatalog:
    boards = db.scalars(select(BoardRow).order_by(BoardRow.name)).all()
    quals = db.scalars(select(QualificationRow).order_by(QualificationRow.name)).all()
    subjects = db.scalars(select(SubjectRow).order_by(SubjectRow.name)).all()
    topics = db.scalars(select(TopicRow).order_by(TopicRow.name)).all()

    def subject_node(s: SubjectRow) -> SubjectNode:
        items = [_topic(t) for t in topics if t.subject_id == s.id]
        return SubjectNode(**_subject(s).model_dump(), topics=items)

    def qualification_node(q: QualificationRow) -> QualificationNode:
        items = [subject_node(s) for s in subjects if s.qualification_id == q.id]
        return QualificationNode(**_qualification(q).model_dump(), subjects=items)

    return CurriculumCatalog(
        boards=[
            BoardNode(
                **_board(b).model_dump(),
                qualifications=[qualification_node(q) for q in quals if q.board_id == b.id],
            )
            for b in boards
        ]
    )


def prerequisites_of(db: Session, concept_ids: list[str]) -> dict[str, list[str]]:
    """Direct prerequisites of each concept (empty list when none), sorted for stable output."""
    found: dict[str, list[str]] = {c: [] for c in concept_ids}
    if concept_ids:
        edges = db.scalars(
            select(ConceptPrerequisiteRow)
            .where(ConceptPrerequisiteRow.concept_id.in_(concept_ids))
            .order_by(ConceptPrerequisiteRow.prerequisite_id)
        ).all()
        for e in edges:
            found[e.concept_id].append(e.prerequisite_id)
    return found


def concepts(db: Session, concept_ids: list[str]) -> list[Concept]:
    """Concepts in the given order (unknown IDs skipped), each with its prerequisites."""
    rows = {r.id: r for r in db.scalars(select(ConceptRow).where(ConceptRow.id.in_(concept_ids)))}
    prerequisites = prerequisites_of(db, list(rows))
    return [
        Concept(
            concept_id=c.id,
            topic_id=c.topic_id,
            name=c.name,
            description=c.description,
            prerequisite_concept_ids=prerequisites[c.id],
        )
        for cid in concept_ids
        if (c := rows.get(cid)) is not None
    ]


def get_topic(db: Session, topic_id: str) -> TopicDetail:
    topic = db.get(TopicRow, topic_id)
    if topic is None:
        raise not_found("Topic", topic_id)
    subject = db.get(SubjectRow, topic.subject_id)
    qualification = db.get(QualificationRow, subject.qualification_id)
    board = db.get(BoardRow, qualification.board_id)

    def rows(model):
        return db.scalars(select(model).where(model.topic_id == topic_id).order_by(model.id)).all()

    return TopicDetail(
        **_topic(topic).model_dump(),
        board=_board(board),
        qualification=_qualification(qualification),
        subject=_subject(subject),
        objectives=[
            LearningObjective(
                objective_id=o.id, topic_id=o.topic_id, code=o.code, description=o.description
            )
            for o in rows(LearningObjectiveRow)
        ],
        concepts=concepts(db, [c.id for c in rows(ConceptRow)]),
        misconceptions=[
            Misconception(
                misconception_id=m.id,
                topic_id=m.topic_id,
                concept_id=m.concept_id,
                label=m.label,
                description=m.description,
            )
            for m in rows(MisconceptionRow)
        ],
        lessons=[LessonRef(lesson_id=x.id, title=x.title) for x in rows(LessonRow)],
    )


def get_lesson(db: Session, lesson_id: str) -> Lesson:
    r = db.get(LessonRow, lesson_id)
    if r is None:
        raise not_found("Lesson", lesson_id)
    return Lesson(
        lesson_id=r.id,
        topic_id=r.topic_id,
        title=r.title,
        objective_ids=r.objective_ids,
        concept_ids=r.concept_ids,
        summary=r.summary,
        worked_examples=[WorkedExample.model_validate(e) for e in r.worked_examples],
    )


def list_topic_questions(db: Session, topic_id: str) -> QuestionList:
    if db.get(TopicRow, topic_id) is None:
        raise not_found("Topic", topic_id)
    rows = db.scalars(
        select(QuestionRow).where(QuestionRow.topic_id == topic_id).order_by(QuestionRow.position)
    ).all()
    return QuestionList(topic_id=topic_id, questions=[_question(r) for r in rows])


def get_question(db: Session, question_id: str) -> Question:
    r = db.get(QuestionRow, question_id)
    if r is None:
        raise not_found("Question", question_id)
    return _question(r)


def get_question_with_reference(db: Session, question_id: str) -> QuestionWithReference:
    """Server-side only (P13 checker / P14 hints). Never return this from a student endpoint."""
    r = db.get(QuestionRow, question_id)
    if r is None:
        raise not_found("Question", question_id)
    return QuestionWithReference(
        **_question(r).model_dump(), reference=QuestionReference.model_validate(r.reference)
    )

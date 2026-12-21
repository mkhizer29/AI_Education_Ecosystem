"""Load backend/seed/*.json into the database.

    python -m app.db.seed           # seed only if the database is empty
    python -m app.db.seed --reset   # drop all tables, recreate, seed (destroys local data)

Seed files are validated against the shared contracts before anything is written.
"""

import argparse
import json
import logging
from pathlib import Path

from pydantic import Field
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.contracts.common import ClassId, ContractModel, StudentId, TeacherId
from app.contracts.curriculum import (
    Board,
    Concept,
    LearningObjective,
    Lesson,
    Misconception,
    Qualification,
    QuestionWithReference,
    Subject,
    TopicSummary,
)
from app.core.config import BACKEND_DIR, get_settings
from app.db.base import Base
from app.db.models import (
    BoardRow,
    ClassRow,
    ConceptPrerequisiteRow,
    ConceptRow,
    EnrollmentRow,
    LearningObjectiveRow,
    LessonRow,
    MisconceptionRow,
    QualificationRow,
    QuestionRow,
    SubjectRow,
    TopicRow,
    UserRow,
)
from app.db.session import create_db_engine, create_session_factory, init_db
from app.domains.learning import step_checker
from app.domains.papers.seed import load_seed_papers, seed_papers

logger = logging.getLogger("app.seed")

SEED_DIR = BACKEND_DIR / "seed"


class SeedPerson(ContractModel):
    user_id: str
    display_name: str


class SeedClass(ContractModel):
    class_id: ClassId
    teacher_id: TeacherId
    name: str
    student_ids: list[StudentId]


class SeedIdentities(ContractModel):
    teachers: list[SeedPerson]
    students: list[SeedPerson]
    classes: list[SeedClass]


class SeedCurriculum(ContractModel):
    note: str | None = Field(default=None, alias="_note")
    boards: list[Board]
    qualifications: list[Qualification]
    subjects: list[Subject]
    topics: list[TopicSummary]
    objectives: list[LearningObjective]
    concepts: list[Concept]
    misconceptions: list[Misconception]
    lessons: list[Lesson]
    questions: list[QuestionWithReference]


def load_seed_files(seed_dir: Path = SEED_DIR) -> tuple[SeedIdentities, SeedCurriculum]:
    identities = SeedIdentities.model_validate(
        json.loads((seed_dir / "identities.json").read_text(encoding="utf-8"))
    )
    curriculum = SeedCurriculum.model_validate(
        json.loads((seed_dir / "curriculum.json").read_text(encoding="utf-8"))
    )
    validate_references(identities, curriculum)
    return identities, curriculum


def validate_references(identities: SeedIdentities, cur: SeedCurriculum) -> None:
    """Catch broken cross-references in seed content before it reaches the database."""
    problems: list[str] = []

    def check(ids: list[str] | str | None, known: set[str], where: str) -> None:
        for value in [ids] if isinstance(ids, str) else ids or []:
            if value not in known:
                problems.append(f"{where}: unknown id '{value}'")

    teachers = {p.user_id for p in identities.teachers}
    students = {p.user_id for p in identities.students}
    for p in identities.teachers:
        if not p.user_id.startswith("tch_"):
            problems.append(f"teacher id must start with 'tch_': {p.user_id}")
    for p in identities.students:
        if not p.user_id.startswith("stu_"):
            problems.append(f"student id must start with 'stu_': {p.user_id}")
    for c in identities.classes:
        check(c.teacher_id, teachers, f"class {c.class_id}.teacher_id")
        check(c.student_ids, students, f"class {c.class_id}.student_ids")

    boards = {b.board_id for b in cur.boards}
    quals = {q.qualification_id for q in cur.qualifications}
    subjects = {s.subject_id for s in cur.subjects}
    topics = {t.topic_id for t in cur.topics}
    objectives = {o.objective_id for o in cur.objectives}
    concepts = {c.concept_id for c in cur.concepts}
    miscs = {m.misconception_id for m in cur.misconceptions}

    for q in cur.qualifications:
        check(q.board_id, boards, f"qualification {q.qualification_id}")
    for s in cur.subjects:
        check(s.qualification_id, quals, f"subject {s.subject_id}")
    for t in cur.topics:
        check(t.subject_id, subjects, f"topic {t.topic_id}")
    for item in [*cur.objectives, *cur.concepts, *cur.misconceptions]:
        check(item.topic_id, topics, f"{type(item).__name__} in topic {item.topic_id}")
    for m in cur.misconceptions:
        check(m.concept_id, concepts, f"misconception {m.misconception_id}.concept_id")
    for c in cur.concepts:
        check(c.prerequisite_concept_ids, concepts, f"concept {c.concept_id}.prerequisites")
        if len(set(c.prerequisite_concept_ids)) != len(c.prerequisite_concept_ids):
            problems.append(f"concept {c.concept_id}: duplicate prerequisite ids")
    problems.extend(_prerequisite_cycles(cur))
    for lesson in cur.lessons:
        where = f"lesson {lesson.lesson_id}"
        check(lesson.topic_id, topics, where)
        check(lesson.objective_ids, objectives, where)
        check(lesson.concept_ids, concepts, where)
    for q in cur.questions:
        where = f"question {q.question_id}"
        check(q.topic_id, topics, where)
        check(q.objective_ids, objectives, where)
        check(q.concept_ids, concepts, where)
        check([k.misconception_id for k in q.reference.known_mistakes], miscs, where)
        missing = set(q.answer_variables) - set(q.reference.final_answer)
        if missing:
            problems.append(f"{where}: final_answer missing {sorted(missing)}")
        elif not q.reference.given_equations or not step_checker.is_valid_example(
            ", ".join(q.reference.given_equations),
            q.answer_variables,
            step_checker.solution_values(q.reference),
        ):
            problems.append(f"{where}: given_equations unreadable or not solved by final_answer")

    if problems:
        raise ValueError("Invalid seed data:\n  " + "\n  ".join(problems))


def _prerequisite_cycles(cur: SeedCurriculum) -> list[str]:
    edges = {c.concept_id: c.prerequisite_concept_ids for c in cur.concepts}
    state: dict[str, str] = {}  # visiting | done

    def visit(concept_id: str, path: list[str]) -> list[str]:
        if state.get(concept_id) == "done" or concept_id not in edges:
            return []
        if state.get(concept_id) == "visiting":
            return [f"prerequisite cycle: {' -> '.join([*path, concept_id])}"]
        state[concept_id] = "visiting"
        found = [p for pre in edges[concept_id] for p in visit(pre, [*path, concept_id])]
        state[concept_id] = "done"
        return found

    return [p for concept_id in edges for p in visit(concept_id, [])]


def is_seeded(session: Session) -> bool:
    return session.scalar(select(TopicRow.id).limit(1)) is not None


def write_seed(session: Session, identities: SeedIdentities, cur: SeedCurriculum) -> None:
    for p in identities.teachers:
        session.add(UserRow(id=p.user_id, role="teacher", display_name=p.display_name))
    for p in identities.students:
        session.add(UserRow(id=p.user_id, role="student", display_name=p.display_name))
    session.flush()
    for c in identities.classes:
        session.add(ClassRow(id=c.class_id, teacher_id=c.teacher_id, name=c.name))
        session.flush()
        for sid in c.student_ids:
            session.add(EnrollmentRow(class_id=c.class_id, student_id=sid))

    for b in cur.boards:
        session.add(BoardRow(id=b.board_id, name=b.name, short_name=b.short_name))
    session.flush()
    for q in cur.qualifications:
        session.add(QualificationRow(id=q.qualification_id, board_id=q.board_id, name=q.name))
    session.flush()
    for s in cur.subjects:
        session.add(
            SubjectRow(
                id=s.subject_id,
                qualification_id=s.qualification_id,
                name=s.name,
                syllabus_code=s.syllabus_code,
                syllabus_version=s.syllabus_version,
            )
        )
    session.flush()
    for t in cur.topics:
        session.add(
            TopicRow(id=t.topic_id, subject_id=t.subject_id, name=t.name, description=t.description)
        )
    session.flush()
    for o in cur.objectives:
        session.add(
            LearningObjectiveRow(
                id=o.objective_id, topic_id=o.topic_id, code=o.code, description=o.description
            )
        )
    for c in cur.concepts:
        session.add(
            ConceptRow(id=c.concept_id, topic_id=c.topic_id, name=c.name, description=c.description)
        )
    session.flush()
    for c in cur.concepts:
        for prerequisite_id in c.prerequisite_concept_ids:
            session.add(
                ConceptPrerequisiteRow(concept_id=c.concept_id, prerequisite_id=prerequisite_id)
            )
    for m in cur.misconceptions:
        session.add(
            MisconceptionRow(
                id=m.misconception_id,
                topic_id=m.topic_id,
                concept_id=m.concept_id,
                label=m.label,
                description=m.description,
            )
        )
    for lesson in cur.lessons:
        session.add(
            LessonRow(
                id=lesson.lesson_id,
                topic_id=lesson.topic_id,
                title=lesson.title,
                summary=lesson.summary,
                objective_ids=lesson.objective_ids,
                concept_ids=lesson.concept_ids,
                worked_examples=[e.model_dump(mode="json") for e in lesson.worked_examples],
            )
        )
    for position, q in enumerate(cur.questions):
        session.add(
            QuestionRow(
                id=q.question_id,
                topic_id=q.topic_id,
                position=position,
                title=q.title,
                prompt=q.prompt,
                prompt_latex=q.prompt_latex,
                answer_variables=q.answer_variables,
                marks=q.marks,
                difficulty=q.difficulty,
                objective_ids=q.objective_ids,
                concept_ids=q.concept_ids,
                source=q.source.model_dump(mode="json"),
                reference=q.reference.model_dump(mode="json"),
            )
        )
    session.commit()


def seed_database(engine: Engine, *, reset: bool = False) -> bool:
    """Seed the database. Returns True if data was written."""
    identities, curriculum = load_seed_files()
    if reset:
        import app.db.models  # noqa: F401

        Base.metadata.drop_all(engine)
    init_db(engine)
    papers = load_seed_papers(SEED_DIR)
    session = create_session_factory(engine)()
    try:
        written = False
        if not is_seeded(session):
            write_seed(session, identities, curriculum)
            written = True
        else:
            # Already seeded: add curriculum rows that are new in the seed files (e.g. new
            # subjects), never touching or deleting existing rows or anyone's work.
            written = add_missing_curriculum(session, curriculum)
        # Papers (E01) are added to existing databases too, so no reset is needed for them.
        return seed_papers(session, papers) > 0 or written
    finally:
        session.close()


def add_missing_curriculum(session: Session, cur: SeedCurriculum) -> bool:
    """Insert curriculum rows whose IDs are not in the database yet. Returns True if any were."""
    added = 0

    def missing(model: type, key: str) -> bool:
        return session.get(model, key) is None

    for s in cur.subjects:
        if missing(SubjectRow, s.subject_id):
            session.add(SubjectRow(id=s.subject_id, qualification_id=s.qualification_id,
                                   name=s.name, syllabus_code=s.syllabus_code,
                                   syllabus_version=s.syllabus_version))  # fmt: skip
            added += 1
    session.flush()
    for t in cur.topics:
        if missing(TopicRow, t.topic_id):
            session.add(TopicRow(id=t.topic_id, subject_id=t.subject_id, name=t.name,
                                 description=t.description))  # fmt: skip
            added += 1
    session.flush()
    for o in cur.objectives:
        if missing(LearningObjectiveRow, o.objective_id):
            session.add(LearningObjectiveRow(id=o.objective_id, topic_id=o.topic_id, code=o.code,
                                             description=o.description))  # fmt: skip
            added += 1
    for c in cur.concepts:
        if missing(ConceptRow, c.concept_id):
            session.add(ConceptRow(id=c.concept_id, topic_id=c.topic_id, name=c.name,
                                   description=c.description))  # fmt: skip
            added += 1
    session.flush()
    for m in cur.misconceptions:
        if missing(MisconceptionRow, m.misconception_id):
            session.add(MisconceptionRow(id=m.misconception_id, topic_id=m.topic_id,
                                         concept_id=m.concept_id, label=m.label,
                                         description=m.description))  # fmt: skip
            added += 1
    for lesson in cur.lessons:
        if missing(LessonRow, lesson.lesson_id):
            session.add(LessonRow(
                id=lesson.lesson_id, topic_id=lesson.topic_id, title=lesson.title,
                summary=lesson.summary, objective_ids=lesson.objective_ids,
                concept_ids=lesson.concept_ids,
                worked_examples=[e.model_dump(mode="json") for e in lesson.worked_examples],
            ))  # fmt: skip
            added += 1
    if added:
        session.commit()
    return added > 0


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed the development database.")
    parser.add_argument(
        "--reset", action="store_true", help="Drop and recreate all tables first (deletes data)."
    )
    args = parser.parse_args()
    logging.basicConfig(level="INFO", format="%(levelname)s %(message)s")
    settings = get_settings()
    engine = create_db_engine(settings)
    written = seed_database(engine, reset=args.reset)
    target = settings.resolved_database_url
    logger.info("Seeded %s" if written else "Database already seeded: %s", target)


if __name__ == "__main__":
    main()

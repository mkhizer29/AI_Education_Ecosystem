"""Curriculum hierarchy, lessons and questions (seeded from backend/seed/)."""

from typing import Any

from sqlalchemy import JSON, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class BoardRow(Base):
    __tablename__ = "boards"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    short_name: Mapped[str] = mapped_column(String(50))


class QualificationRow(Base):
    __tablename__ = "qualifications"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    board_id: Mapped[str] = mapped_column(ForeignKey("boards.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))


class SubjectRow(Base):
    __tablename__ = "subjects"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    qualification_id: Mapped[str] = mapped_column(ForeignKey("qualifications.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    syllabus_code: Mapped[str | None] = mapped_column(String(50))
    syllabus_version: Mapped[str | None] = mapped_column(String(50))


class TopicRow(Base):
    __tablename__ = "topics"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    subject_id: Mapped[str] = mapped_column(ForeignKey("subjects.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text)


class LearningObjectiveRow(Base):
    __tablename__ = "learning_objectives"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    topic_id: Mapped[str] = mapped_column(ForeignKey("topics.id"), index=True)
    code: Mapped[str | None] = mapped_column(String(50))
    description: Mapped[str] = mapped_column(Text)


class ConceptRow(Base):
    __tablename__ = "concepts"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    topic_id: Mapped[str] = mapped_column(ForeignKey("topics.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text)


class MisconceptionRow(Base):
    __tablename__ = "misconceptions"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    topic_id: Mapped[str] = mapped_column(ForeignKey("topics.id"), index=True)
    concept_id: Mapped[str | None] = mapped_column(ForeignKey("concepts.id"))
    label: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text)


class LessonRow(Base):
    __tablename__ = "lessons"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    topic_id: Mapped[str] = mapped_column(ForeignKey("topics.id"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    summary: Mapped[str] = mapped_column(Text)
    objective_ids: Mapped[list[str]] = mapped_column(JSON, default=list)
    concept_ids: Mapped[list[str]] = mapped_column(JSON, default=list)
    worked_examples: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)


class QuestionRow(Base):
    __tablename__ = "questions"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    topic_id: Mapped[str] = mapped_column(ForeignKey("topics.id"), index=True)
    position: Mapped[int] = mapped_column(Integer, default=0)
    title: Mapped[str] = mapped_column(String(200))
    prompt: Mapped[str] = mapped_column(Text)
    prompt_latex: Mapped[str | None] = mapped_column(Text)
    answer_variables: Mapped[list[str]] = mapped_column(JSON, default=list)
    marks: Mapped[int] = mapped_column(Integer)
    difficulty: Mapped[str] = mapped_column(String(16))
    objective_ids: Mapped[list[str]] = mapped_column(JSON, default=list)
    concept_ids: Mapped[list[str]] = mapped_column(JSON, default=list)
    source: Mapped[dict[str, Any]] = mapped_column(JSON)
    # Server-side only: final answer, reference steps, known mistakes (QuestionReference).
    reference: Mapped[dict[str, Any]] = mapped_column(JSON)


# --- Additive (A03 slice for A04-A06). New table only: create_all() adds it to an existing
# database, but the prerequisite content arrives only with `npm run seed` (reset).


class ConceptPrerequisiteRow(Base):
    """`concept_id` needs `prerequisite_id` first. Edges may cross topics; the graph is acyclic."""

    __tablename__ = "concept_prerequisites"

    concept_id: Mapped[str] = mapped_column(ForeignKey("concepts.id"), primary_key=True)
    prerequisite_id: Mapped[str] = mapped_column(ForeignKey("concepts.id"), primary_key=True)

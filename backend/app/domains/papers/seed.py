"""Load backend/seed/papers.json (E01, FYP-28).

Runs on every seed, not only into an empty database: papers whose ID is missing are added, so an
existing development database gets the sample papers without a reset. A published seed paper
must pass the licensing gate, otherwise seeding stops with an error.
"""

import json
import logging
from pathlib import Path

from pydantic import Field, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.contracts.common import BoardId, ContractModel, PaperId, SubjectId, TopicId
from app.contracts.papers import (
    PaperFormat,
    PaperQuestionInput,
    PaperSource,
    PaperStatus,
)
from app.db.base import utcnow
from app.db.models import PaperRow, TopicRow
from app.domains.papers import licensing, service

logger = logging.getLogger("app.seed.papers")


class SeedPaper(ContractModel):
    paper_id: PaperId
    title: str
    series: str
    board_id: BoardId
    subject_id: SubjectId
    topic_ids: list[TopicId]
    format: PaperFormat
    status: PaperStatus
    file: str | None = Field(default=None, description="PDF in seed/papers/ (pdf papers).")
    page_count: int | None = Field(default=None, ge=1, description="Structured papers only.")
    duration_minutes: int | None = None
    instructions: list[str]
    source: PaperSource
    questions: list[PaperQuestionInput] = Field(min_length=1)

    @model_validator(mode="after")
    def _shape(self) -> "SeedPaper":
        if self.format == "pdf" and (not self.file or self.page_count is not None):
            raise ValueError("pdf papers need `file` and take their page count from it")
        if self.format == "structured" and (self.file or self.page_count is None):
            raise ValueError("structured papers need `page_count` and no `file`")
        if self.status == "published" and licensing.publication_problems(self.source):
            raise ValueError(
                f"{self.paper_id} is published but fails the licensing gate: "
                + " ".join(licensing.publication_problems(self.source))
            )
        return self


class SeedPapers(ContractModel):
    note: str | None = Field(default=None, alias="_note")
    papers: list[SeedPaper]


def load_seed_papers(seed_dir: Path) -> SeedPapers:
    path = seed_dir / "papers.json"
    if not path.is_file():
        return SeedPapers(papers=[])
    return SeedPapers.model_validate(json.loads(path.read_text(encoding="utf-8")))


def seed_papers(session: Session, seed: SeedPapers) -> int:
    """Add seed papers that are not in the database yet. Returns how many were added."""
    if session.scalar(select(TopicRow.id).limit(1)) is None:
        return 0  # curriculum not seeded; papers reference it
    existing = set(session.scalars(select(PaperRow.id)))
    added = 0
    for paper in seed.papers:
        if paper.paper_id in existing:
            continue
        if paper.format == "pdf":
            assert paper.file is not None
            pdf = (service.SEED_FILES_DIR / paper.file).resolve()
            if not pdf.is_relative_to(service.SEED_FILES_DIR.resolve()) or not pdf.is_file():
                raise ValueError(f"Seed paper {paper.paper_id}: file '{paper.file}' not found")
            page_count = service.pdf_page_count(pdf)
            size = pdf.stat().st_size
        else:
            assert paper.page_count is not None
            page_count, size = paper.page_count, None
        board_id = service.resolve_board(session, paper.subject_id)
        if board_id != paper.board_id:
            raise ValueError(f"Seed paper {paper.paper_id}: subject is not on {paper.board_id}")
        service.check_topics(session, paper.topic_ids)
        questions = service.build_question_rows(
            session, paper.paper_id, page_count, paper.questions
        )
        session.add(
            PaperRow(
                id=paper.paper_id,
                title=paper.title,
                series=paper.series,
                board_id=paper.board_id,
                subject_id=paper.subject_id,
                topic_ids=paper.topic_ids,
                format=paper.format,
                status=paper.status,
                page_count=page_count,
                duration_minutes=paper.duration_minutes,
                instructions=paper.instructions,
                source=paper.source.model_dump(mode="json"),
                created_by=None,
                file_root="seed" if paper.file else None,
                storage_path=paper.file,
                original_filename=paper.file,
                size_bytes=size,
                published_at=utcnow() if paper.status == "published" else None,
            )
        )
        session.flush()
        session.add_all(questions)
        added += 1
    session.commit()
    if added:
        logger.info("Seeded %d past paper(s)", added)
    return added

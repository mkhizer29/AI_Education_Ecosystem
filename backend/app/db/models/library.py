"""Teaching content library (T01): uploaded documents and their extracted text.

New tables only: `create_all` adds them to an existing database, nothing needs a reset.
"""

from sqlalchemy import JSON, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin


class LibraryDocumentRow(TimestampMixin, Base):
    __tablename__ = "library_documents"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    teacher_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    class_id: Mapped[str | None] = mapped_column(ForeignKey("classes.id"), index=True)
    topic_id: Mapped[str | None] = mapped_column(ForeignKey("topics.id"), index=True)
    topic_source: Mapped[str | None] = mapped_column(String(16))  # teacher | auto | null
    category: Mapped[str] = mapped_column(String(16), index=True)
    category_source: Mapped[str] = mapped_column(String(16))  # teacher | auto
    title: Mapped[str] = mapped_column(String(300))
    original_filename: Mapped[str] = mapped_column(String(300))
    format: Mapped[str] = mapped_column(String(8))
    content_type: Mapped[str] = mapped_column(String(100))
    size_bytes: Mapped[int] = mapped_column(Integer)
    # Path relative to FILE_STORAGE_DIR. Never expose it to clients.
    storage_path: Mapped[str] = mapped_column(String(500))
    status: Mapped[str] = mapped_column(String(16), index=True)
    error_code: Mapped[str | None] = mapped_column(String(50))
    error_message: Mapped[str | None] = mapped_column(Text)
    unit_count: Mapped[int | None] = mapped_column(Integer)
    key_terms: Mapped[list[str]] = mapped_column(JSON, default=list)


class LibraryPassageRow(Base):
    __tablename__ = "library_passages"

    id: Mapped[str] = mapped_column(String(100), primary_key=True)
    document_id: Mapped[str] = mapped_column(ForeignKey("library_documents.id"), index=True)
    index: Mapped[int] = mapped_column(Integer)
    number: Mapped[int] = mapped_column(Integer)
    heading: Mapped[str | None] = mapped_column(String(300))
    text: Mapped[str] = mapped_column(Text)

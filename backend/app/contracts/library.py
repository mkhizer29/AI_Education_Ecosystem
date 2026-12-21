"""Teaching content library contracts (T01, FYP-44): documents next to lesson recordings.

Owner: Khizer. Recordings keep their own contract (`teacher.py`); the library lists and searches
both. Passages carry a page/slide/section locator so later answers (T02) can cite them.
"""

from typing import Annotated, Literal

from pydantic import Field

from app.contracts.common import (
    ClassId,
    ContractModel,
    DocumentId,
    ErrorInfo,
    PassageId,
    RecordingId,
    SegmentId,
    TeacherId,
    TopicId,
    UtcDateTime,
)

DocumentFormat = Literal["pdf", "pptx", "docx", "txt", "md"]

DocumentCategory = Literal["notes", "slides", "worksheet", "reference", "other"]

LibraryCategory = Literal["recording", "notes", "slides", "worksheet", "reference", "other"]
"""`recording` for audio/video; the other values are document categories."""

DocumentStatus = Literal["processing", "ready", "failed"]
"""processing → ready. Failed text extraction → `failed` (the file is kept and can be opened)."""

LibraryStatus = Literal["uploaded", "processing", "ready", "failed"]
"""Recordings that are transcribing or summarizing are `processing` here."""

LabelSource = Literal["teacher", "auto"]
"""Who set a category or topic. `auto` comes from the content; teachers can change it."""

LocatorType = Literal["page", "slide", "section"]
"""pdf → page, pptx → slide, docx/txt/md → section (these files have no fixed pages)."""


class LibraryDocument(ContractModel):
    document_id: DocumentId
    teacher_id: TeacherId
    class_id: ClassId | None = Field(
        default=None, description="Null: not tied to one class (usable with every class)."
    )
    topic_id: TopicId | None = None
    topic_source: LabelSource | None = Field(
        default=None, description="`teacher` with a null topic_id: the teacher cleared the topic."
    )
    category: DocumentCategory
    category_source: LabelSource
    title: str
    original_filename: str
    format: DocumentFormat
    content_type: str
    size_bytes: int = Field(ge=0)
    status: DocumentStatus
    error: ErrorInfo | None = None
    locator_type: LocatorType
    unit_count: int | None = Field(
        default=None, ge=0, description="Pages, slides or sections; null until processed."
    )
    key_terms: list[str] = Field(
        description="Main terms found in the text (automatic), most important first."
    )
    created_at: UtcDateTime
    updated_at: UtcDateTime


class UpdateDocumentRequest(ContractModel):
    """Only the fields sent are changed. `class_id` and `topic_id` may be set to null."""

    teacher_id: TeacherId
    title: str | None = Field(default=None, min_length=1, max_length=300)
    category: DocumentCategory | None = None
    class_id: ClassId | None = None
    topic_id: TopicId | None = None


class DocumentPassage(ContractModel):
    """A piece of a document's text, in reading order. Long pages are split into several."""

    passage_id: PassageId
    document_id: DocumentId
    index: int = Field(ge=0)
    locator_type: LocatorType
    number: int = Field(ge=1, description="1-based page, slide or section number.")
    heading: str | None = None
    text: str


class DocumentPassageList(ContractModel):
    document_id: DocumentId
    passages: list[DocumentPassage]


class LibraryMatch(ContractModel):
    """Where a search matched: a transcript time, or a document page/slide/section."""

    kind: Literal["transcript", "passage"]
    segment_id: SegmentId | None = None
    start_ms: int | None = Field(default=None, ge=0)
    end_ms: int | None = Field(default=None, ge=0)
    passage_id: PassageId | None = None
    locator_type: LocatorType | None = None
    number: int | None = Field(default=None, ge=1)
    snippet: str


class LibraryItem(ContractModel):
    """A recording or document in one shape. Exactly one of the two IDs is set."""

    item_type: Literal["recording", "document"]
    recording_id: RecordingId | None = None
    document_id: DocumentId | None = None
    teacher_id: TeacherId
    class_id: ClassId | None = None
    topic_id: TopicId | None = None
    topic_source: LabelSource | None = None
    category: LibraryCategory
    category_source: LabelSource
    title: str
    original_filename: str
    content_type: str
    size_bytes: int = Field(ge=0)
    status: LibraryStatus
    error: ErrorInfo | None = None
    key_terms: list[str]
    matches: list[LibraryMatch] = Field(
        description="Best matching places for the search text; empty without a search."
    )
    created_at: UtcDateTime
    updated_at: UtcDateTime


class LibraryItemList(ContractModel):
    items: list[LibraryItem]
    total: int = Field(ge=0, description="Matching items before limit/offset.")
    limit: int = Field(ge=1)
    offset: int = Field(ge=0)


# --- Questions over the whole library (T02, FYP-45) ---

LibraryItemId = Annotated[
    str,
    Field(
        pattern=r"^(rec|doc)_[a-z0-9_]+$",
        max_length=80,
        description="A RecordingId (`rec_...`) or DocumentId (`doc_...`).",
    ),
]

AnswerSupport = Literal["explicit", "inferred", "none"]
"""explicit = stated in the cited sources; inferred = only implied, or the cited audio is unclear;
none = not found."""


class LibraryQuestionRequest(ContractModel):
    """Without filters, every processed recording and document of the teacher is searched."""

    teacher_id: TeacherId
    question: str = Field(min_length=1, max_length=2000)
    class_id: ClassId | None = None
    topic_id: TopicId | None = None
    item_ids: list[LibraryItemId] = Field(
        default_factory=list, max_length=20, description="Answer from these items only."
    )


class LibrarySource(ContractModel):
    """Evidence for an answer: a transcript line (time) or a document passage (page/slide/section).

    IDs, times and numbers come from stored data, never from the model.
    """

    kind: Literal["transcript", "passage"]
    title: str = Field(description="Title of the recording or document.")
    recording_id: RecordingId | None = None
    segment_id: SegmentId | None = None
    start_ms: int | None = Field(default=None, ge=0)
    end_ms: int | None = Field(default=None, ge=0)
    document_id: DocumentId | None = None
    passage_id: PassageId | None = None
    locator_type: LocatorType | None = None
    number: int | None = Field(default=None, ge=1)
    quote: str | None = Field(
        default=None, description="Short excerpt, verified word for word in the original text."
    )
    uncertain: bool = Field(
        default=False, description="The speech was hard to recognise: check the audio."
    )


class LibraryCoverage(ContractModel):
    """What was searched for this answer, so a 'not found' can be judged."""

    recordings_searched: int = Field(ge=0)
    documents_searched: int = Field(ge=0)
    not_searchable: int = Field(
        ge=0, description="Items in scope without readable text (not processed or failed)."
    )
    partial: bool = Field(
        description="True for broad questions, which use a sample of the newest items."
    )


class LibraryAnswer(ContractModel):
    question: str
    answer: str
    answerable: bool = Field(description="False when the searched material has no answer.")
    support: AnswerSupport
    sources: list[LibrarySource]
    coverage: LibraryCoverage
    created_at: UtcDateTime

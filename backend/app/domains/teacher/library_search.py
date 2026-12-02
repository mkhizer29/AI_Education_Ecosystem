"""List and search a teacher's recordings and documents together (T01). Owner: Khizer.

Plain word search in the database, no AI call and no extra service. Search terms are lightly
stemmed and match the start of a word. Snippets always quote the original text.
"""

import re
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import ColumnElement, func, or_, select
from sqlalchemy.orm import Session

from app.contracts.library import LibraryItem, LibraryItemList, LibraryMatch
from app.db.models import (
    LibraryDocumentRow,
    LibraryPassageRow,
    RecordingRow,
    TopicRow,
    TranscriptSegmentRow,
    TranscriptViewSegmentRow,
)
from app.domains.teacher.library_labels import MAX_KEY_TERMS
from app.domains.teacher.library_service import DOCUMENT_FORMATS, error_info
from app.domains.teacher.recording_service import as_utc
from app.domains.teacher.retrieval_service import normalise, terms

MAX_SEARCH_TERMS = 10
MAX_MATCHES = 3
SNIPPET_CHARS = 180

_RECORDING_STATUS = {
    "uploaded": "uploaded",
    "transcribing": "processing",
    "summarizing": "processing",
    "ready": "ready",
    "failed": "failed",
}

Patterns = dict[str, re.Pattern[str]]


@dataclass
class _Found:
    terms: set[str] = field(default_factory=set)
    # (-terms matched, position in the item, match)
    places: list[tuple[int, int, LibraryMatch]] = field(default_factory=list)


def search_terms(query: str) -> list[str]:
    """Distinct search terms: content words (lightly stemmed), else every word typed."""
    found = terms(query) or re.findall(r"\w+", normalise(query))
    return list(dict.fromkeys(found))[:MAX_SEARCH_TERMS]


def _patterns(query: str) -> Patterns:
    """Each term matches the start of a word: "art" finds "artwork", not "start"."""
    return {t: re.compile(rf"(?<!\w){re.escape(t)}") for t in search_terms(query)}


def _like(column: Any, patterns: Patterns) -> ColumnElement[bool]:
    """Cheap database pre-filter; `_hits` then applies the word-start rule."""
    return or_(*(func.lower(column).contains(t, autoescape=True) for t in patterns))


def _hits(text: str, patterns: Patterns) -> set[str]:
    folded = normalise(text)
    return {t for t, p in patterns.items() if p.search(folded)}


def _snippet(text: str, patterns: Patterns) -> str:
    """A short verbatim excerpt around the first match (or the start of the text)."""
    flat = re.sub(r"\s+", " ", text).strip()
    positions = [m.start() for p in patterns.values() if (m := p.search(flat.lower()))]
    start = max(0, min(positions) - SNIPPET_CHARS // 3) if positions else 0
    if start:
        space = flat.find(" ", start)
        start = space + 1 if 0 <= space < start + 25 else start
    end = start + SNIPPET_CHARS
    return ("…" if start else "") + flat[start:end].strip() + ("…" if end < len(flat) else "")


def _find_passages(
    db: Session, documents: list[LibraryDocumentRow], patterns: Patterns
) -> dict[str, _Found]:
    formats = {d.id: d.format for d in documents}
    out: dict[str, _Found] = defaultdict(_Found)
    if not formats:
        return out
    query = select(LibraryPassageRow).where(
        LibraryPassageRow.document_id.in_(formats), _like(LibraryPassageRow.text, patterns)
    )
    for p in db.scalars(query):
        hits = _hits(p.text, patterns)
        if not hits:
            continue
        match = LibraryMatch(
            kind="passage",
            passage_id=p.id,
            locator_type=DOCUMENT_FORMATS[formats[p.document_id]].locator_type,
            number=p.number,
            snippet=_snippet(p.text, patterns),
        )
        out[p.document_id].terms |= hits
        out[p.document_id].places.append((-len(hits), p.index, match))
    return out


def _find_segments(db: Session, recording_ids: list[str], patterns: Patterns) -> dict[str, _Found]:
    """Search the original transcript and any stored English / Roman Urdu view of each line."""
    out: dict[str, _Found] = defaultdict(_Found)
    if not recording_ids:
        return out
    segments: dict[str, TranscriptSegmentRow] = {}
    hits: dict[str, set[str]] = defaultdict(set)
    of_recordings = TranscriptSegmentRow.recording_id.in_(recording_ids)
    originals = select(TranscriptSegmentRow).where(
        of_recordings, _like(TranscriptSegmentRow.text, patterns)
    )
    for s in db.scalars(originals):
        segments[s.id] = s
        hits[s.id] |= _hits(s.text, patterns)
    views = (
        select(TranscriptSegmentRow, TranscriptViewSegmentRow.text)
        .join(
            TranscriptViewSegmentRow,
            TranscriptViewSegmentRow.segment_id == TranscriptSegmentRow.id,
        )
        .where(of_recordings, _like(TranscriptViewSegmentRow.text, patterns))
    )
    for s, view_text in db.execute(views):
        segments[s.id] = s
        hits[s.id] |= _hits(view_text, patterns)
    for segment_id, matched in hits.items():
        if not matched:
            continue
        s = segments[segment_id]
        match = LibraryMatch(
            kind="transcript",
            segment_id=s.id,
            start_ms=s.start_ms,
            end_ms=s.end_ms,
            snippet=_snippet(s.text, patterns),
        )
        out[s.recording_id].terms |= matched
        out[s.recording_id].places.append((-len(matched), s.index, match))
    return out


def _recording_terms(row: RecordingRow) -> list[str]:
    """Topics the stored P08 summary found in the lesson."""
    covered = (row.summary or {}).get("topics_covered") or []
    labels = [t["label"] for t in covered if t.get("label")]
    return list(dict.fromkeys(labels))[:MAX_KEY_TERMS]


def _labels(row: LibraryDocumentRow | RecordingRow) -> list[str]:
    return _recording_terms(row) if isinstance(row, RecordingRow) else (row.key_terms or [])


def _item(row: LibraryDocumentRow | RecordingRow, matches: list[LibraryMatch]) -> LibraryItem:
    if isinstance(row, RecordingRow):
        own = {
            "item_type": "recording",
            "recording_id": row.id,
            "topic_source": "teacher" if row.topic_id else None,
            "category": "recording",
            "category_source": "teacher",
            "status": _RECORDING_STATUS[row.status],
        }
    else:
        own = {
            "item_type": "document",
            "document_id": row.id,
            "topic_source": row.topic_source,
            "category": row.category,
            "category_source": row.category_source,
            "status": row.status,
        }
    return LibraryItem(
        **own,
        teacher_id=row.teacher_id,
        class_id=row.class_id,
        topic_id=row.topic_id,
        title=row.title,
        original_filename=row.original_filename,
        content_type=row.content_type,
        size_bytes=row.size_bytes,
        error=error_info(row.error_code, row.error_message),
        key_terms=_labels(row),
        matches=matches,
        created_at=as_utc(row.created_at),
        updated_at=as_utc(row.updated_at),
    )


def _documents(db: Session, teacher_id: str, filters: dict[str, str | None]) -> list:
    query = select(LibraryDocumentRow).where(LibraryDocumentRow.teacher_id == teacher_id)
    if filters["class_id"]:
        # A document without a class is usable with every class.
        query = query.where(
            or_(
                LibraryDocumentRow.class_id == filters["class_id"],
                LibraryDocumentRow.class_id.is_(None),
            )
        )
    for name in ("topic_id", "category", "status"):
        if filters[name]:
            query = query.where(getattr(LibraryDocumentRow, name) == filters[name])
    return list(db.scalars(query))


def _recordings(db: Session, teacher_id: str, filters: dict[str, str | None]) -> list:
    query = select(RecordingRow).where(RecordingRow.teacher_id == teacher_id)
    for name in ("class_id", "topic_id"):
        if filters[name]:
            query = query.where(getattr(RecordingRow, name) == filters[name])
    if filters["status"]:
        states = [s for s, shown in _RECORDING_STATUS.items() if shown == filters["status"]]
        query = query.where(RecordingRow.status.in_(states))
    return list(db.scalars(query))


def list_items(
    db: Session,
    *,
    teacher_id: str,
    q: str | None,
    class_id: str | None,
    topic_id: str | None,
    category: str | None,
    status: str | None,
    limit: int,
    offset: int,
) -> LibraryItemList:
    """Newest first. With `q`, every search term must appear somewhere in the item (title, file
    name, topic, key terms or text): title matches rank first, then the place matching most terms.
    """
    filters = {
        "class_id": class_id,
        "topic_id": topic_id,
        "category": category,
        "status": status,
    }
    documents = _documents(db, teacher_id, filters) if category != "recording" else []
    recordings = _recordings(db, teacher_id, filters) if category in (None, "recording") else []

    searching = bool(q and q.strip())
    patterns = _patterns(q or "")
    if searching and not patterns:  # only punctuation was typed
        return LibraryItemList(items=[], total=0, limit=limit, offset=offset)
    found: dict[str, _Found] = {}
    topic_names: dict[str, str] = {}
    if searching:
        found |= _find_passages(db, documents, patterns)
        found |= _find_segments(db, [r.id for r in recordings], patterns)
        topic_names = {t.id: t.name for t in db.scalars(select(TopicRow))}

    ranked: list[tuple[tuple, LibraryItem]] = []
    for row in [*documents, *recordings]:
        rank: tuple = (0, 0)
        matches: list[LibraryMatch] = []
        if searching:
            here = found.get(row.id, _Found())
            in_title = _hits(row.title, patterns)
            topic = topic_names.get(row.topic_id or "", "")
            meta = " ".join([row.original_filename, topic, *_labels(row)])
            everywhere = in_title | here.terms | _hits(re.sub(r"[_\-.]+", " ", meta), patterns)
            if len(everywhere) < len(patterns):
                continue
            places = sorted(here.places, key=lambda place: place[:2])
            rank = (-len(in_title), places[0][0] if places else 0)
            matches = [match for _, _, match in places[:MAX_MATCHES]]
        item = _item(row, matches)
        ranked.append(((*rank, -item.created_at.timestamp(), row.id), item))
    ranked.sort(key=lambda entry: entry[0])
    return LibraryItemList(
        items=[item for _, item in ranked[offset : offset + limit]],
        total=len(ranked),
        limit=limit,
        offset=offset,
    )

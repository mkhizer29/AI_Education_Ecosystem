"""Find evidence for a question across a teacher's recordings and documents (T02). Owner: Khizer.

Lexical ranking over stored text, like P09 but over many items. No vector database or extra
service; A02 (curriculum retrieval) can replace `find()` later without changing callers.

- Recordings are searched in windows of consecutive lines (original text plus any stored English /
  Roman Urdu view); documents by passage. Each line or passage stays separately citable.
- Rare words weigh more; matching more of the question's words weighs more; words from an item's
  title help choose between items. One item cannot use up all the context.
- Broad questions ("what have I taught?") use a sample of the newest items and say so.
"""

import math
from collections import Counter, defaultdict
from dataclasses import dataclass, field

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.db.models import (
    LibraryDocumentRow,
    LibraryPassageRow,
    RecordingRow,
    TranscriptSegmentRow,
    TranscriptViewSegmentRow,
)
from app.domains.teacher import transcription_service
from app.domains.teacher.library_service import DOCUMENT_FORMATS
from app.domains.teacher.qa_service import ready_views
from app.domains.teacher.retrieval_service import terms, words_match

CONTEXT_BUDGET_BYTES = 5_500  # ~1.8K tokens: fits the Groq free tier with the prompt and answer
WINDOW_CHARS = 500
MAX_CHUNKS = 10
MAX_CHUNKS_PER_ITEM = 4
MAX_PASSAGE_HITS = 400
PREFILTER_CHARS = 4  # `words_match` never matches words that differ in their first 4 letters
BROAD_ITEMS = 8
BROAD_LINES_PER_ITEM = 3
TITLE_WEIGHT = 0.5


@dataclass(frozen=True)
class Line:
    """One citable piece of text: a transcript line or a document passage."""

    id: str
    item_id: str
    title: str
    text: str
    start_ms: int | None = None
    end_ms: int | None = None
    locator_type: str | None = None
    number: int | None = None
    rendering: str | None = None  # stored English view; never quoted
    uncertain: bool = False

    @property
    def is_transcript(self) -> bool:
        return self.start_ms is not None


@dataclass(frozen=True)
class Chunk:
    item_id: str
    order: int
    lines: tuple[Line, ...]
    search_text: str

    @property
    def size(self) -> int:
        return sum(
            len(x.text.encode()) + len((x.rendering or "").encode()) + 40 for x in self.lines
        )


@dataclass
class Scope:
    """The items a question may be answered from."""

    recordings: list[RecordingRow] = field(default_factory=list)
    documents: list[LibraryDocumentRow] = field(default_factory=list)
    not_searchable: int = 0

    @property
    def titles(self) -> dict[str, str]:
        return {row.id: row.title for row in [*self.recordings, *self.documents]}

    def fingerprint(self) -> tuple:
        rows = [*self.recordings, *self.documents]
        return tuple(sorted((r.id, r.title, str(r.updated_at)) for r in rows))


@dataclass
class Found:
    chunks: list[Chunk]
    query_terms: list[str]


# --- Scope -----------------------------------------------------------------------------------


def load_scope(
    db: Session,
    teacher_id: str,
    *,
    class_id: str | None,
    topic_id: str | None,
    item_ids: list[str],
) -> Scope:
    """Items owned by the teacher that match the filters. Only `ready` ones are searchable."""
    recordings = select(RecordingRow).where(RecordingRow.teacher_id == teacher_id)
    documents = select(LibraryDocumentRow).where(LibraryDocumentRow.teacher_id == teacher_id)
    if class_id:
        recordings = recordings.where(RecordingRow.class_id == class_id)
        documents = documents.where(
            or_(LibraryDocumentRow.class_id == class_id, LibraryDocumentRow.class_id.is_(None))
        )
    if topic_id:
        recordings = recordings.where(RecordingRow.topic_id == topic_id)
        documents = documents.where(LibraryDocumentRow.topic_id == topic_id)
    if item_ids:
        recordings = recordings.where(RecordingRow.id.in_(item_ids))
        documents = documents.where(LibraryDocumentRow.id.in_(item_ids))
    scope = Scope()
    for row in db.scalars(recordings):
        if row.status == "ready":
            scope.recordings.append(row)
        else:
            scope.not_searchable += 1
    for row in db.scalars(documents):
        if row.status == "ready":
            scope.documents.append(row)
        else:
            scope.not_searchable += 1
    return scope


# --- Building chunks ---------------------------------------------------------------------------


def _passage_line(p: LibraryPassageRow, document: LibraryDocumentRow) -> Line:
    return Line(
        id=p.id,
        item_id=document.id,
        title=document.title,
        text=p.text,
        locator_type=DOCUMENT_FORMATS[document.format].locator_type,
        number=p.number,
    )


def _passage_chunk(p: LibraryPassageRow, document: LibraryDocumentRow) -> Chunk:
    line = _passage_line(p, document)
    return Chunk(document.id, p.index, (line,), f"{p.heading or ''} {p.text}")


def recording_lines(db: Session, recording: RecordingRow) -> tuple[list[Line], dict[str, str]]:
    """Citable lines of a recording, and the extra search text (stored views) of each line."""
    views = ready_views(db, recording.id)
    quality = transcription_service.load_quality(db, recording.id)
    lines: list[Line] = []
    extra: dict[str, str] = {}
    for s in transcription_service.load_segments(db, recording.id):
        q = quality.get(s.id)
        rendering = views.get("english", {}).get(s.id)
        lines.append(
            Line(
                id=s.id,
                item_id=recording.id,
                title=recording.title,
                text=s.text,
                start_ms=s.start_ms,
                end_ms=s.end_ms,
                rendering=rendering if rendering != s.text else None,
                uncertain=q is not None
                and transcription_service.is_low_confidence(
                    q.avg_logprob, q.compression_ratio, q.no_speech_prob
                ),
            )
        )
        extra[s.id] = " ".join(v[s.id] for v in views.values() if v.get(s.id, s.text) != s.text)
    return lines, extra


def _windows(lines: list[Line], extra: dict[str, str]) -> list[Chunk]:
    chunks: list[Chunk] = []
    group: list[Line] = []
    length = 0
    for line in lines:
        if group and length + len(line.text) > WINDOW_CHARS:
            chunks.append(_window(group, extra, len(chunks)))
            group, length = [], 0
        group.append(line)
        length += len(line.text)
    if group:
        chunks.append(_window(group, extra, len(chunks)))
    return chunks


def _window(group: list[Line], extra: dict[str, str], order: int) -> Chunk:
    text = " ".join(f"{x.text} {extra[x.id]}" for x in group)
    return Chunk(group[0].item_id, order, tuple(group), text)


def _starts(column, query_terms: list[str]):
    """Database pre-filter: a superset of what `words_match` accepts."""
    return or_(
        *(func.lower(column).contains(t[:PREFILTER_CHARS], autoescape=True) for t in query_terms)
    )


def _title_hits(scope: Scope, query_terms: list[str]) -> dict[str, set[str]]:
    hits: dict[str, set[str]] = {}
    for item_id, title in scope.titles.items():
        words = terms(title)
        hits[item_id] = {q for q in query_terms if any(words_match(q, w) for w in words)}
    return hits


def _candidates(db: Session, scope: Scope, query_terms: list[str], named: set[str]) -> list[Chunk]:
    chunks: list[Chunk] = []
    by_id = {d.id: d for d in scope.documents}
    if by_id:
        query = (
            select(LibraryPassageRow)
            .where(
                LibraryPassageRow.document_id.in_(by_id),
                or_(
                    _starts(LibraryPassageRow.text, query_terms),
                    LibraryPassageRow.document_id.in_(named),
                ),
            )
            .order_by(LibraryPassageRow.document_id, LibraryPassageRow.index)
        )
        chunks += [_passage_chunk(p, by_id[p.document_id]) for p in db.scalars(query)]
    ids = [r.id for r in scope.recordings]
    if ids:
        hit = set(
            db.scalars(
                select(TranscriptSegmentRow.recording_id)
                .where(
                    TranscriptSegmentRow.recording_id.in_(ids),
                    _starts(TranscriptSegmentRow.text, query_terms),
                )
                .distinct()
            )
        )
        hit |= set(
            db.scalars(
                select(TranscriptViewSegmentRow.recording_id)
                .where(
                    TranscriptViewSegmentRow.recording_id.in_(ids),
                    _starts(TranscriptViewSegmentRow.text, query_terms),
                )
                .distinct()
            )
        )
        for recording in scope.recordings:
            if recording.id in hit or recording.id in named:
                chunks += _windows(*recording_lines(db, recording))
    return chunks


# --- Ranking -----------------------------------------------------------------------------------


def find(db: Session, scope: Scope, question: str, extra_terms: list[str] | None = None) -> Found:
    """Best matching chunks within the context budget, best first. Empty when nothing matches."""
    query_terms = list(
        dict.fromkeys(terms(question) + [t for x in extra_terms or [] for t in terms(x)])
    )
    if not query_terms:
        return Found([], [])
    in_title = _title_hits(scope, query_terms)
    named = {item_id for item_id, hits in in_title.items() if hits}
    matched: list[tuple[Chunk, set[str], str]] = []
    frequency: Counter[str] = Counter()
    candidates = _candidates(db, scope, query_terms, named)
    for chunk in candidates:
        words = terms(chunk.search_text)
        distinct = set(words)
        hits = {q for q in query_terms if any(words_match(q, w) for w in distinct)}
        frequency.update(hits)
        if hits or in_title[chunk.item_id]:
            matched.append((chunk, hits, " ".join(words)))

    total = max(len(candidates), 1)

    def weight(term: str) -> float:
        return 1.0 + math.log(1 + total / max(frequency[term], 1))

    scored: list[tuple[float, Chunk]] = []
    for chunk, hits, text in matched:
        title_only = in_title[chunk.item_id] - hits
        score = sum(weight(t) for t in hits) + TITLE_WEIGHT * sum(weight(t) for t in title_only)
        for a, b in zip(query_terms, query_terms[1:], strict=False):
            if a in hits and b in hits and f"{a} {b}" in text:
                score += 1.5
        share = len(hits | title_only) / len(query_terms)
        scored.append((score * (0.5 + 0.5 * share), chunk))
    scored.sort(key=lambda pair: (-pair[0], pair[1].item_id, pair[1].order))
    return Found(_select([c for _, c in scored[:MAX_PASSAGE_HITS]]), query_terms)


def _select(ranked: list[Chunk]) -> list[Chunk]:
    """Take the best chunks that fit, without letting one item crowd out the others."""
    several = len({c.item_id for c in ranked}) > 1
    per_item: Counter[str] = Counter()
    chosen: list[Chunk] = []
    used = 0
    for chunk in ranked:
        if len(chosen) == MAX_CHUNKS:
            break
        if several and per_item[chunk.item_id] >= MAX_CHUNKS_PER_ITEM:
            continue
        if chosen and used + chunk.size > CONTEXT_BUDGET_BYTES:
            continue
        chosen.append(chunk)
        per_item[chunk.item_id] += 1
        used += chunk.size
    return chosen


def broad_sample(db: Session, scope: Scope) -> list[Chunk]:
    """A few lines from each of the newest items: summary evidence, else an even spread."""
    items = sorted(
        [*scope.recordings, *scope.documents], key=lambda r: (r.created_at, r.id), reverse=True
    )[:BROAD_ITEMS]
    budget = CONTEXT_BUDGET_BYTES // max(len(items), 1)
    chunks: list[Chunk] = []
    for row in items:
        if isinstance(row, RecordingRow):
            lines, _ = recording_lines(db, row)
            topics = (row.summary or {}).get("topics_covered") or []
            cited = {e.get("segment_id") for t in topics for e in t.get("evidence") or []}
            chosen = [x for x in lines if x.id in cited] or lines
        else:
            passages = db.scalars(
                select(LibraryPassageRow)
                .where(LibraryPassageRow.document_id == row.id)
                .order_by(LibraryPassageRow.index)
            ).all()
            chosen = [_passage_line(p, row) for p in passages]
        step = max(1, len(chosen) // BROAD_LINES_PER_ITEM)
        kept: list[Line] = []
        used = 0
        for line in chosen[::step][:BROAD_LINES_PER_ITEM]:
            size = len(line.text.encode()) + 40
            if kept and used + size > budget:
                break
            kept.append(line)
            used += size
        if kept:
            chunks.append(Chunk(row.id, 0, tuple(kept), ""))
    return chunks


def by_item(chunks: list[Chunk]) -> dict[str, list[Line]]:
    """Lines grouped by item (best item first), in reading order within each item."""
    grouped: dict[str, list[Chunk]] = defaultdict(list)
    for chunk in chunks:
        grouped[chunk.item_id].append(chunk)
    return {
        item_id: [line for c in sorted(group, key=lambda c: c.order) for line in c.lines]
        for item_id, group in grouped.items()
    }

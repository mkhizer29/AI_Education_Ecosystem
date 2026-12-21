"""Recording-scoped transcript retrieval for the Virtual TA (P09). Owner: Khizer.

Picks the transcript lines most likely to answer a teacher's question, within a fixed size budget
(sized for the Groq free tier's 8K tokens/minute). No vector database or external service: a
lexical ranker that is deliberately simple to replace later (e.g. with embeddings) behind
`retrieve()`.

How it works:
- Each segment is indexed by its ORIGINAL text plus, when already cached, its English and
  English + Roman Urdu display views (P08 bilingual views). That lets "kya samjhaya", "explain"
  and Urdu-script questions match Urdu explanations. Evidence always points at the original.
- Question terms are normalised (case, punctuation, English/Roman-Urdu/Urdu stopwords, light
  suffix stripping) and matched by prefix ("recursion" ~ "recursive"); rarer terms weigh more
  (IDF within the recording) and consecutive question terms found together get a phrase bonus.
- Specific questions: best-scoring lines plus their neighbours, in time order.
- Broad questions ("what did I cover?"): the stored summary's evidence lines plus an evenly spread
  sample of the lecture.
- Short recordings that fit the budget are always included in full.
"""

import math
import re
import unicodedata
from dataclasses import dataclass, field

from app.db.models import TranscriptSegmentRow

CONTEXT_BUDGET_BYTES = 6_000  # ~2K tokens of transcript per question
NEIGHBOURS = 1
MAX_HITS = 12

_TOKEN = re.compile(r"\w+", re.UNICODE)

# Each block ends with whitespace so the implicitly concatenated strings never fuse words.
STOPWORDS = frozenset(
    # English
    """a an the and or but if of to in on at by for from with about as is are was were be been
    being do does did done have has had i me my we our you your he she it they them this that
    these those what which who whom when where why how any some all can could would should will
    shall may might must not no yes there here than then so very just also into over out up down
    lecture lesson recording talk talked say said tell told mention mentioned please point time
    moment explain explained explaining """
    # Roman Urdu
    """maine mainay mai main mein me hum ham ap aap tum ne nay ka ki ke ko se say hai hain tha thi
    the thay kya kia kyun kaise kab kahan kis kisi koi kuch aur ya bhi to toh ye yeh wo woh is us
    iss uss isko usko iske uske iska uska ek aik bare baray mutaliq liye diya kiya kya tha raha
    rahi rahe sakta sakti hota hoti hote karo kar kara karna karta karti karte """
    # Urdu script
    """کیا کی کے کا کو سے نے میں ہے ہیں تھا تھی تھے اور یہ وہ اس ان پر بھی تو ایک کوئی کچھ
    کب کہاں کیوں کیسے کس جو """
    # Hindi (Whisper sometimes writes Urdu speech in Devanagari)
    """क्या की के का को से ने में है हैं था थी थे और यह वह इस उस पर भी तो एक कोई कुछ""".split()
)

# Questions about the whole lesson rather than a specific detail.
BROAD_PATTERNS = re.compile(
    r"\b(cover(ed)?|summar\w*|overview|topics?|taught|teach|main points|key points|overall|"
    r"everythw*|whole lecture|samjhaya|samjhaaya|parhaya|padhaya|parhaaya|bataya|discuss(ed)?)\b"
    r"|سمجھایا|پڑھایا|بتایا|خلاصہ",
    re.IGNORECASE,
)


def normalise(text: str) -> str:
    return unicodedata.normalize("NFKC", text).lower()


def _stem(token: str) -> str:
    for suffix in ("ations", "ation", "ings", "ing", "ies", "ed", "es", "s"):
        if token.isascii() and len(token) > len(suffix) + 3 and token.endswith(suffix):
            return token[: -len(suffix)]
    return token


def terms(text: str) -> list[str]:
    """Content terms of a text (stopwords removed, lightly stemmed), in order."""
    out = []
    for raw in _TOKEN.findall(normalise(text)):
        if raw in STOPWORDS or (raw.isascii() and len(raw) < 2) or raw.isdigit() and len(raw) < 2:
            continue
        out.append(_stem(raw))
    return out


def words_match(q: str, t: str) -> bool:
    """Same word, a prefix of it ("array"/"arrays"), or a shared stem ("recursion"/"recursive")."""
    if q == t:
        return True
    short, long = (q, t) if len(q) <= len(t) else (t, q)
    if len(short) >= 4 and long.startswith(short):
        return True
    shared = 0
    for a, b in zip(q, t, strict=False):
        if a != b:
            break
        shared += 1
    return shared >= 6


def term_overlap(wanted: list[str], text_terms: list[str]) -> int:
    """How many distinct `wanted` terms match some term of a text (used by P10 objective links)."""
    pool = set(text_terms)
    return sum(1 for w in set(wanted) if any(words_match(w, t) for t in pool))


@dataclass(frozen=True)
class Candidate:
    segment: TranscriptSegmentRow
    views: tuple[str, ...] = ()  # cached English / Roman Urdu renderings (never quotes)


@dataclass
class Retrieval:
    segments: list[TranscriptSegmentRow]  # chosen lines, in time order
    broad: bool
    matched: bool  # at least one line matched the question terms
    query_terms: list[str] = field(default_factory=list)
    full_transcript: bool = False


def is_broad(question: str) -> bool:
    """Broad = nothing specific left once "cover / taught / samjhaya / topics"-style words go.

    "What did I cover?" and "Maine kya samjhaya tha?" are broad; "Did I cover recursion?" and
    "Array index kis time samjhaya?" are specific.
    """
    specific = [t for t in terms(question) if not BROAD_PATTERNS.fullmatch(t)]
    return not specific


def _size(seg: TranscriptSegmentRow) -> int:
    return len(seg.text.encode("utf-8")) + 24


def _even_sample(segments: list[TranscriptSegmentRow], budget: int) -> list[TranscriptSegmentRow]:
    if not segments:
        return []
    average = max(1, sum(_size(s) for s in segments) // len(segments))
    count = max(1, min(len(segments), budget // average))
    step = len(segments) / count
    return [segments[int(i * step)] for i in range(count)]


def _fit(chosen: list[TranscriptSegmentRow], budget: int) -> list[TranscriptSegmentRow]:
    """Keep lines in priority order until the budget is used; return them in time order."""
    kept, used, seen = [], 0, set()
    for seg in chosen:
        if seg.id in seen:
            continue
        if used + _size(seg) > budget and kept:
            continue
        kept.append(seg)
        seen.add(seg.id)
        used += _size(seg)
    return sorted(kept, key=lambda s: s.index)


def retrieve(
    question: str,
    candidates: list[Candidate],
    *,
    summary_segment_ids: list[str] | None = None,
    extra_terms: list[str] | None = None,
    budget: int = CONTEXT_BUDGET_BYTES,
) -> Retrieval:
    segments = [c.segment for c in candidates]
    query_terms = list(
        dict.fromkeys(terms(question) + [t for x in extra_terms or [] for t in terms(x)])
    )
    broad = is_broad(question)

    if sum(_size(s) for s in segments) <= budget:  # short lesson: give the model everything
        matched = any(_score(query_terms, c, {}) > 0 for c in candidates) if query_terms else False
        return Retrieval(segments, broad, matched, query_terms, full_transcript=True)

    if broad:
        by_id = {s.id: s for s in segments}
        anchors = [by_id[i] for i in summary_segment_ids or [] if i in by_id]
        anchor_budget = min(budget // 2, sum(_size(s) for s in anchors))
        chosen = _fit(anchors, anchor_budget)
        rest = [s for s in segments if s.id not in {c.id for c in chosen}]
        chosen += _even_sample(rest, budget - sum(_size(s) for s in chosen))
        return Retrieval(_fit(chosen, budget), True, bool(anchors), query_terms)

    document_freq = _document_frequency(query_terms, candidates)
    scored = sorted(
        (
            (score, c.segment)
            for c in candidates
            if (score := _score(query_terms, c, document_freq)) > 0
        ),
        key=lambda pair: (-pair[0], pair[1].index),
    )
    if not scored:
        return Retrieval(_even_sample(segments, budget), False, False, query_terms)

    chosen: list[TranscriptSegmentRow] = []
    for _, seg in scored[:MAX_HITS]:
        lo, hi = max(0, seg.index - NEIGHBOURS), min(len(segments) - 1, seg.index + NEIGHBOURS)
        chosen.append(seg)  # the hit first, so it survives budget trimming
        chosen.extend(s for s in segments[lo : hi + 1] if s.id != seg.id)
    return Retrieval(_fit(chosen, budget), False, True, query_terms)


def _segment_terms(candidate: Candidate) -> list[str]:
    return terms(" ".join((candidate.segment.text, *candidate.views)))


def _document_frequency(query_terms: list[str], candidates: list[Candidate]) -> dict[str, int]:
    freq = dict.fromkeys(query_terms, 0)
    for c in candidates:
        seg_terms = set(_segment_terms(c))
        for q in query_terms:
            if any(words_match(q, t) for t in seg_terms):
                freq[q] += 1
    return freq


def _score(query_terms: list[str], candidate: Candidate, document_freq: dict[str, int]) -> float:
    seg_terms = _segment_terms(candidate)
    if not seg_terms:
        return 0.0
    total = max(1, len(document_freq) and max(document_freq.values()) or 1)
    score, hits = 0.0, []
    for q in query_terms:
        if any(words_match(q, t) for t in seg_terms):
            df = document_freq.get(q, 1) or 1
            score += 1.0 + math.log(1 + total / df)
            hits.append(q)
    text = " ".join(seg_terms)
    for a, b in zip(query_terms, query_terms[1:], strict=False):  # phrase bonus
        if a in hits and b in hits and f"{a} {b}" in text:
            score += 1.5
    return score

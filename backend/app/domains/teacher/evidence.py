"""Shared evidence validation for teacher-facing AI output. Owner: Khizer.

Used by P08 summaries, P09 Virtual TA answers and P10 teaching feedback, so every claim follows
the same rules:
- The model cites short refs (`S12`) for lines it was shown; unknown refs are dropped.
- Segment IDs and timestamps always come from the stored segment, never from the model.
- A quote is kept only if it appears verbatim (ignoring case, punctuation and spacing) in the
  ORIGINAL transcript text of the cited line. Translations/transliterations never qualify.
"""

import re
from collections.abc import Collection, Iterable, Mapping
from typing import Any, Protocol

from app.contracts.teacher import EvidenceRef

MAX_QUOTE_CHARS = 300


class Line(Protocol):
    """Anything shaped like a stored transcript segment."""

    id: str
    start_ms: int
    end_ms: int
    text: str


_REF = re.compile(r"\W*(S\d+)\b", re.IGNORECASE)


def ref_key(value: Any) -> str:
    """The ref a citation names. Models sometimes copy the whole label: "[S1 page 2]" -> "S1"."""
    match = _REF.match(str(value or ""))
    return match.group(1).upper() if match else ""


def normalise_for_match(text: str) -> str:
    return " ".join(re.sub(r"[^\w\s']", " ", text.lower()).split())


def verbatim_quote(value: Any, original_text: str) -> str | None:
    """The cleaned quote if it appears in `original_text`, else None (never shown as a quote)."""
    if not isinstance(value, str):
        return None
    quote = " ".join(value.split())[:MAX_QUOTE_CHARS]
    if not quote or not normalise_for_match(quote):
        return None
    return quote if normalise_for_match(quote) in normalise_for_match(original_text) else None


def resolve_evidence(
    raw: Iterable[Any] | None,
    refs: Mapping[str, Line],
    recording_id: str,
    *,
    exclude: Collection[str] = (),
) -> dict[str, EvidenceRef]:
    """Validated evidence keyed by segment ID, in citation order.

    `raw` is the model's `[{"ref": "S3", "quote": "..."}]`. Refs not in `refs`, duplicates and
    segments listed in `exclude` (e.g. low-confidence lines) are dropped.
    """
    evidence: dict[str, EvidenceRef] = {}
    for item in raw or []:
        if not isinstance(item, dict):
            continue
        line = refs.get(ref_key(item.get("ref")))
        if line is None or line.id in evidence or line.id in exclude:
            continue
        evidence[line.id] = EvidenceRef(
            recording_id=recording_id,
            segment_id=line.id,
            start_ms=line.start_ms,
            end_ms=line.end_ms,
            quote=verbatim_quote(item.get("quote"), line.text),
        )
    return evidence

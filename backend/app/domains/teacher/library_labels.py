"""Automatic category, topic and key terms for library documents (T01). Rules only, no AI call.

These are suggestions: they are stored with source `auto`, never replace a teacher's choice, and
the topic is only set when the document clearly matches one curriculum topic.
"""

import re
from collections import Counter
from dataclasses import dataclass

from app.domains.teacher.document_text import Extracted
from app.domains.teacher.retrieval_service import STOPWORDS, normalise, term_overlap, terms

MAX_KEY_TERMS = 8
_WORD = re.compile(r"[^\W\d_]{3,}", re.UNICODE)
_SKIP = STOPWORDS | frozenset(
    """page pages slide slides section chapter figure table notes note example examples question
    questions answer answers exercise exercises worksheet homework name date class marks mark
    today let lets use used using get got make made see also each every one two three first second
    next now new same other another which while because between more most many much such only both
    than them these those been being were will would should could often always never with without
    write find show work solve step steps following given above below give gives take""".split()
)

_WORKSHEET = re.compile(
    r"\b(worksheets?|exercises?|homework|quiz(?:zes)?|problem set"
    r"|practice (?:questions?|paper|sheet)"
    r"|past papers?|assignments?)\b",
    re.IGNORECASE,
)
_NOTES = re.compile(r"\b(notes?|handouts?|summary|revision guide|lecture)\b", re.IGNORECASE)
_REFERENCE = re.compile(
    r"\b(syllabus|textbook|formula (?:sheet|booklet)|glossary|mark scheme|scheme of work)\b",
    re.IGNORECASE,
)
_SLIDES = re.compile(r"\b(slides?|presentation|ppt)\b", re.IGNORECASE)


@dataclass(frozen=True)
class TopicLabels:
    """A curriculum topic with the words used to recognise it."""

    topic_id: str
    name: str
    concept_names: tuple[str, ...]


def detect_category(title: str, filename: str, fmt: str, extracted: Extracted) -> str:
    """The title and filename decide first, then the format, then the opening lines."""
    named = re.sub(r"[_\-.]+", " ", f"{title} {filename}")
    for pattern, category in (
        (_WORKSHEET, "worksheet"),
        (_REFERENCE, "reference"),
        (_SLIDES, "slides"),
        (_NOTES, "notes"),
    ):
        if pattern.search(named):
            return category
    if fmt == "pptx" or (fmt == "pdf" and extracted.landscape):
        return "slides"
    if _WORKSHEET.search(extracted.text[:400]):
        return "worksheet"
    return "notes"


def detect_topic(text: str, topics: list[TopicLabels]) -> str | None:
    """The one topic this document is clearly about, else None (also when two tie).

    Every word of the topic's name must appear, or at least 60% of them plus one full concept name.
    """
    found = list(set(terms(text)))
    scored: list[tuple[float, str]] = []
    for topic in topics:
        wanted = set(terms(topic.name))
        if not wanted:
            continue
        share = term_overlap(list(wanted), found) / len(wanted)
        concepts = 0
        for name in topic.concept_names:
            words = set(terms(name))
            concepts += bool(words) and term_overlap(list(words), found) == len(words)
        if share == 1 or (share >= 0.6 and concepts):
            scored.append((share + concepts, topic.topic_id))
    scored.sort(reverse=True)
    if not scored or (len(scored) > 1 and scored[0][0] == scored[1][0]):
        return None
    return scored[0][1]


def key_terms(text: str, limit: int = MAX_KEY_TERMS) -> list[str]:
    """Most frequent words and two-word phrases, longest phrase preferred."""
    words: Counter[str] = Counter()
    phrases: Counter[str] = Counter()
    for line in normalise(text).split("\n"):
        previous = None
        last_end = -1
        for match in _WORD.finditer(line):
            word = match.group()
            if word in _SKIP:
                previous = None
                continue
            words[word] += 1
            if previous and line[last_end : match.start()] == " ":
                phrases[f"{previous} {word}"] += 1
            previous, last_end = word, match.end()
    ranked = [(count * 1.6, term) for term, count in phrases.items() if count >= 2]
    ranked += [(count, term) for term, count in words.items() if count >= 2 and len(term) >= 4]
    ranked.sort(key=lambda item: (-item[0], item[1]))
    chosen: list[str] = []
    for _, term in ranked:
        # "equations" adds nothing once "linear equations" is chosen.
        stems = set(terms(term))
        if any(stems & set(terms(c)) for c in chosen):
            continue
        chosen.append(term)
        if len(chosen) == limit:
            break
    return chosen

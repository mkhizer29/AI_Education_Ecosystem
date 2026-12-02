"""Tells a whole teaching turn in the chosen personality, without letting the facts drift.

The composer first builds the turn from checked content (topic pack sentences, board items,
question). Then, beat by beat, this module decides the words:

* with a language model, each teaching beat is *retold* in character and checked against the
  checked sentence it came from. A beat that fails any check keeps its built-in telling, so one
  bad beat never costs the rest;
* without a model (or for a rejected beat) the checked sentences are kept word for word and
  wrapped in the personality's own lines (`delivery.py`).

What the model can never change: the number and order of beats, what is drawn in each beat, every
LaTeX expression (swapped for tokens before it sees the text, put back after), every number, the
question, its choices and the answer key.

The checks are deliberately strict rather than clever. A retelling must keep the lesson's key
terms and most of the sentence's other content words ("chemical gossip happens" is not "chemical
reactions happen"), may not bring in a key term its beat doesn't mention (that is how "the nucleus
gives the cell energy" would sneak in), must keep negations, amounts and opposites (most/all,
add/subtract, many/few), must really be a retelling and not a copy, and must not ask the student
anything: the engine asks.
"""

import json
import logging
import re
from dataclasses import dataclass, field
from difflib import SequenceMatcher
from random import Random
from typing import Any

from app.domains.instructor.replies import latex_to_words, to_speech
from app.domains.tutor import delivery, safety

logger = logging.getLogger("app.tutor")

# Roles whose words may be retold by the model. Hints and questions always keep their wording.
RETELLABLE = {"hook", "explain", "example", "worked", "remediate", "recap", "skipped"}
MAX_RETOLD_BEATS = 12

_MATH = re.compile(r"\$[^$\n]+\$")
_TOKEN = re.compile(r"\[\[M(\d+)\]\]")
_DIGITS = re.compile(r"\d+(?:\.\d+)?")
_SENTENCE = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9'\"$(\[])")
_NEGATION = re.compile(
    r"\b(?:not|no|never|none|nothing|neither|nor|without|cannot|isn|aren|wasn|don|doesn|didn|"
    r"can|won|wouldn|couldn|shouldn|hasn|haven)(?:'t|’t)\b|"
    r"\b(?:not|no|never|none|nothing|neither|nor|without|cannot)\b",
    re.IGNORECASE,
)
_ASKS_STUDENT = re.compile(
    r"\b(?:your turn|try this|try one|have a go|what do you think|can you (?:tell|guess|name)|"
    r"which (?:one|of these)|answer (?:this|me))\b",
    re.IGNORECASE,
)
# Words whose meaning must not flip. If one side is in the checked sentence, the retelling must
# not swap in the other.
_INVENTED_MARKS = re.compile(
    r"\b(?:one|two|three|four|five|six|full|each|single)\s+(?:method |accuracy )?marks?\b|"
    r"\bmarks? each\b|\bworth (?:a|one|two|three|four) marks?\b",
    re.IGNORECASE,
)
_OPPOSITES = [
    (r"add(?:s|ed|ing)?", r"subtract(?:s|ed|ing)?"),
    (r"multipl(?:y|ies|ied|ying)", r"divid(?:e|es|ed|ing)"),
    (r"opposite", r"same"),
    (r"positive", r"negative"),
    (r"many|lots|more|plenty", r"few|fewer|less|hardly any"),
    (r"increas(?:e|es|ed|ing)", r"decreas(?:e|es|ed|ing)"),
    (r"both", r"only one|either one"),
    (r"inside", r"outside"),
    (r"releas(?:e|es|ed|ing)", r"absorb(?:s|ed|ing)?|us(?:es|ed) up"),
]
_STOP = {
    "about", "after", "again", "answer", "because", "before", "being", "between", "called", "could",
    "equation", "every", "example", "first", "found", "given", "going", "great", "label", "never",
    "other", "question", "result", "right", "second", "should", "their", "there", "these", "thing",
    "think", "those", "three", "under", "value", "values", "watch", "where", "which", "while",
    "would", "write", "needed", "needs", "comes", "holds", "quiet", "house", "busy", "lots",
    "start", "check", "clue", "reason", "supplies", "inside", "outside", "today", "notice",
    "really", "around", "little", "always", "already", "another", "someone", "something",
    "together", "through", "without", "working", "happens", "happen", "contains", "things",
    "parts", "supply", "place", "person", "people",
}  # fmt: skip
CONTENT_SHARE = 0.7  # of a sentence's longer content words a retelling has to keep
COPY_RATIO = 0.9  # more similar than this is a copy, not a retelling
_ACRONYM = re.compile(r"\b[A-Z]{2,5}\b")
_AMOUNT_WORD = re.compile(r"\b(most|many|few|fewer|some|all|every|both|half|only)\b", re.I)
AMOUNT_REACH = 6  # an amount must stay this close to the thing it counts
_AMOUNTS = [(r"most", r"all|every|only"), (r"some", r"all|every|no"), (r"all|every", r"some|most")]


@dataclass
class Beat:
    """One spoken beat of the turn, before and after it is voiced."""

    event: dict[str, Any]  # the `speak` event (edited in place)
    role: str
    board: list[dict[str, Any]] = field(default_factory=list)  # board actions of this beat
    block: int = 0  # which explanation block it belongs to
    first: bool = True
    last: bool = True


# --- Key terms ---------------------------------------------------------------------------------
def _stem(word: str) -> str:
    """Crude stem: enough to match nucleus/nuclei, mitochondria/mitochondrion, cancel/cancels."""
    w = word.lower()
    if len(w) <= 4:
        return w
    return w[: max(4, min(len(w) - 2, 8))]


def vocabulary(beats: list[Beat], extra: list[str]) -> set[str]:
    """Stems of the lesson's key terms: what is written or labelled on the board in this turn,
    plus `extra` (unit titles, answer keywords). These are the words facts hang on."""
    texts = list(extra)
    for beat in beats:
        for a in beat.board:
            if a.get("style") == "heading":
                continue  # "Today's lesson", or a unit title (already in `extra`)
            texts += [str(a.get(k) or "") for k in ("text", "label", "title", "note")]
            texts += [str(p.get("label") or "") for p in a.get("parts") or []]
    words = re.findall(r"[A-Za-z][A-Za-z']{3,}", " ".join(texts))
    return {_stem(w) for w in words if w.lower() not in _STOP and len(w) >= 5}


def taught_terms(beats: list[Beat], answers: list[str]) -> set[str]:
    """Names this turn teaches or asks about (diagram labels, answer keywords): the opening line
    must leave them to the beats."""
    labels = [str(p.get("label") or "") for b in beats for a in b.board
              for p in a.get("parts") or []]  # fmt: skip
    return vocabulary([], [*labels, *answers])


def _terms_in(text: str, vocab: set[str]) -> set[str]:
    words = {w.lower() for w in re.findall(r"[A-Za-z][A-Za-z']{3,}", _MATH.sub(" ", text))}
    return {v for v in vocab if any(w.startswith(v) for w in words)}


def content_words(text: str) -> list[str]:
    """The longer meaning-carrying words of a sentence, in order, without repeats."""
    words = re.findall(r"[A-Za-z][A-Za-z']{4,}", _TOKEN.sub(" ", _MATH.sub(" ", text)))
    out: dict[str, str] = {}
    for w in words:
        if w.lower() not in _STOP and "'" not in w:
            out.setdefault(_stem(w), w)
    return list(out.values())


def focus_of(beat: Beat) -> str | None:
    """What this beat draws, for lines like "Girl, {focus}": "the nucleus"."""
    for action in beat.board:
        labels = [p.get("label") for p in action.get("parts") or [] if p.get("label")]
        if labels:
            name = str(labels[-1]).split(":")[0].strip()
            if 0 < len(name) <= 24 and re.fullmatch(r"[A-Za-z][A-Za-z \-]+", name):
                return name if name[:2].isupper() else "the " + name.lower()
    return None


# --- Retelling check ---------------------------------------------------------------------------
def tokenise(text: str) -> tuple[str, list[str]]:
    """Swap every $LaTeX$ span for [[M1]], [[M2]], ... so the model cannot touch the maths."""
    spans: list[str] = []

    def swap(m: re.Match[str]) -> str:
        spans.append(m.group(0))
        return f"[[M{len(spans)}]]"

    return _MATH.sub(swap, text), spans


def restore(text: str, spans: list[str]) -> str:
    return _TOKEN.sub(lambda m: spans[int(m.group(1)) - 1], text)


def label_names(beats: list[Beat]) -> list[str]:
    """Multi-word names written on the diagram, kept whole in every retelling."""
    labels = [str(p.get("label") or "") for b in beats for a in b.board
              for p in a.get("parts") or []]  # fmt: skip
    return [n for n in (x.split(":")[0].strip() for x in labels) if " " in n]


def rejection(
    canonical: str,
    retold: str,
    vocab: set[str],
    forbidden: list[str],
    names: list[str] | None = None,
    mild_language: bool = False,
) -> str | None:
    """Why this retelling can't be used, or None if it is faithful. Both are tokenised."""
    if not retold.strip():
        return "empty"
    want = [m.group(0) for m in _TOKEN.finditer(canonical)]
    got = [m.group(0) for m in _TOKEN.finditer(retold)]
    if want != got:
        return "changed the maths"
    plain_c, plain_r = _TOKEN.sub(" ", canonical), _TOKEN.sub(" ", retold)
    if re.search(r"[$=\\{}<>_#*]", plain_r):
        return "wrote maths or markup"
    if sorted(_DIGITS.findall(plain_c)) != sorted(_DIGITS.findall(plain_r)):
        return "changed a number"
    words_c, words_r = len(plain_c.split()), len(plain_r.split())
    if words_r < max(3, words_c * 0.45) or words_r > max(45, words_c * 2.6):
        return f"length ({words_c} -> {words_r} words)"
    for name in names or []:  # "cell membrane" must not become "outer membrane"
        if name.lower() in plain_c.lower() and name.lower() not in plain_r.lower():
            return f"lost the name '{name}'"
    if _INVENTED_MARKS.search(plain_r) and not _INVENTED_MARKS.search(plain_c):
        return "invented a mark allocation"
    have, need = _terms_in(plain_r, vocab), _terms_in(plain_c, vocab)
    if need - have:
        return f"dropped {sorted(need - have)}"
    if have - need:
        return f"brought in {sorted(have - need)}"
    lost = set(_ACRONYM.findall(plain_c)) - set(_ACRONYM.findall(plain_r)) - {"OK"}
    if lost:
        return f"dropped {sorted(lost)}"
    if moved := _moved_amount(plain_c, plain_r):
        return f"changed an amount ('{moved}')"
    content = {_stem(w) for w in content_words(plain_c)}
    if content:
        kept = {c for c in content if re.search(rf"\b{re.escape(c)}", plain_r, re.I)}
        if len(kept) / len(content) < CONTENT_SHARE:
            return f"lost content {sorted(content - kept)}"
    for amount, other in _AMOUNTS:
        if (
            re.search(rf"\b(?:{amount})\b", plain_c, re.I)
            and not re.search(rf"\b(?:{amount})\b", plain_r, re.I)
            and re.search(rf"\b(?:{other})\b", plain_r, re.I)
            and not re.search(rf"\b(?:{other})\b", plain_c, re.I)
        ):
            return "changed an amount"
    for a, b in _OPPOSITES:
        for left, right in ((a, b), (b, a)):
            in_c = [bool(re.search(rf"\b(?:{w})\b", plain_c, re.I)) for w in (left, right)]
            in_r = [bool(re.search(rf"\b(?:{w})\b", plain_r, re.I)) for w in (left, right)]
            if in_c[0] and not in_c[1] and in_r[1] and not in_r[0]:
                return "flipped a meaning"
    if _NEGATION.search(plain_c) and not _NEGATION.search(plain_r):
        return "lost a 'not'"
    if not _NEGATION.search(plain_c):
        for sentence in _SENTENCE.split(plain_r):
            if _NEGATION.search(sentence) and _terms_in(sentence, vocab):
                return "negated a key term"
    if _ASKS_STUDENT.search(plain_r) or plain_r.rstrip().endswith("?"):
        return "asked the student"
    if safety.is_unsafe_output(_without_words(plain_r, plain_c), mild_language):
        return "unsafe wording"
    if safety.reveals_answer(plain_r, forbidden):
        return "reveals the answer"
    return None


def _moved_amount(plain: str, retold: str) -> str | None:
    """An amount that no longer counts what it counted: "most of the reactions happen" must not
    become "the reactions throw the most drama". Returns the amount word."""
    for m in _AMOUNT_WORD.finditer(plain):
        after = re.findall(r"[A-Za-z']+", plain[m.end() :])[:AMOUNT_REACH]
        counted = {_stem(w) for w in after if len(w) >= 5 and w.lower() not in _STOP}
        if not counted:
            continue
        for hit in re.finditer(rf"\b{m[1]}\b", retold, re.I):
            near = re.findall(r"[A-Za-z']+", retold[hit.end() :])[: AMOUNT_REACH + 2]
            if any(w.lower().startswith(c) for w in near for c in counted):
                break
        else:
            return m[1].lower()
    return None


def is_copy(canonical: str, retold: str) -> bool:
    """The checked sentence handed back (nearly) unchanged: that beat gets the built-in telling,
    which at least sounds like the personality."""
    squash = lambda t: re.sub(r"[^a-z0-9\[\] ]", "", t.lower())  # noqa: E731
    return SequenceMatcher(None, squash(canonical), squash(retold)).ratio() >= COPY_RATIO


def _without_words(text: str, allowed: str) -> str:
    """`text` without the words of the checked sentence ("a fat storage cell" is biology)."""
    keep = {w.lower() for w in re.findall(r"[A-Za-z']+", allowed)}
    return " ".join(w for w in re.findall(r"[A-Za-z']+", text) if w.lower() not in keep)


def avoid_words(beats: list[Beat], answers: list[str]) -> list[str]:
    """The words behind `taught_terms`, to ask the model to leave them to the beats."""
    labels = [str(p.get("label") or "") for b in beats for a in b.board
              for p in a.get("parts") or []]  # fmt: skip
    words = re.findall(r"[A-Za-z]{5,}", " ".join([*labels, *answers]).lower())
    return sorted({w for w in words if w not in _STOP})[:24]


def new_terms(text: str, allowed: list[str], vocab: set[str]) -> set[str]:
    """Key terms in `text` that appear in none of the `allowed` texts."""
    permitted: set[str] = set()
    for a in allowed:
        permitted |= _terms_in(a, vocab)
    return _terms_in(text, vocab) - permitted


def speech_for(text: str, canonical_text: str, canonical_speech: str) -> str:
    """Spoken form of voiced text: maths in words, and initialisms spelled out the way the
    checked speech spells them ("D N A")."""
    spoken = _MATH.sub(lambda m: " " + latex_to_words(m.group(0).strip("$")) + " ", text)
    spoken = to_speech(spoken)
    for word in set(re.findall(r"\b[A-Z]{2,5}\b", canonical_text)):
        spelled = " ".join(word)
        if spelled in canonical_speech:
            spoken = re.sub(rf"\b{word}\b", spelled, spoken)
    return re.sub(r"\s+([.,!?;:])", r"\1", re.sub(r"\s{2,}", " ", spoken)).strip()


# --- Built-in telling --------------------------------------------------------------------------
def opener(text: str) -> str:
    """How a line starts (its first two words): no catchphrase opens two lines of one turn."""
    return " ".join(re.findall(r"[a-z']+", text.lower())[:2])


def _pick(
    options: list[str],
    key: str,
    rng: Random,
    seen: dict[str, list[int]],
    focus: str | None,
    avoid: set[str] | None = None,
) -> str:
    """A line not used recently (a shuffle bag kept in the session, so lines don't repeat)."""
    usable = [i for i, o in enumerate(options) if (focus or "{focus}" not in o)
              and opener(o) not in (avoid or ())]  # fmt: skip
    if not usable:
        return ""
    used = seen.setdefault(key, [])
    fresh = [i for i in usable if i not in used]
    if not fresh:
        last = used[-1] if used else None
        used.clear()
        fresh = [i for i in usable if i != last]
        if not fresh:
            return ""  # the only line there is was just said: better nothing than a repeat
    # Prefer a line about the thing being drawn when there is one.
    named = [i for i in fresh if "{focus}" in options[i]]
    pool = named if named and focus and rng.random() < 0.5 else fresh
    index = pool[rng.randrange(len(pool))]
    used.append(index)
    line = options[index].replace("{focus}", focus or "")
    return line


def lead_in(
    personality: str, role: str, rng: Random, seen: dict[str, list[int]], intensity: int = 2
) -> str:
    """The personality's own line before a hint, a question, the plan, ... At intensity 1 it is
    always the shortest, plainest one."""
    options = delivery.get(personality).leads.get(role) or []
    if intensity <= 1 and options:
        return min(options, key=len)
    return _pick(options, f"{personality}.{role}.lead", rng, seen, None)


# The block already announces itself ("Watch how I'd answer one", "Here's another one"): an
# opener in front of it would say the same thing twice.
_ANNOUNCES = re.compile(r"^\s*(?:watch\b|here'?s\b|here is\b|let me (?:show|tell)\b)", re.I)


def wrap_offline(
    beat: Beat,
    personality: str,
    intensity: int,
    rng: Random,
    seen: dict[str, list[int]],
    mild_language: bool = False,
    avoid: set[str] | None = None,
) -> tuple[str, str]:
    """Checked sentences, word for word, with the personality's lines around them.

    The lines are transitions, never padding: an opener leads into a block (its first beat), a
    short link carries a long explanation on from one drawing to the next, and a tail lands the
    block (its last beat). An opener never names the part being drawn, so nothing is announced
    before the block's own first sentence sets it up.

    Intensity 1 (subtle): openers only. 2 (expressive): openers and tails. 3 (full): openers,
    links between every beat of an explanation, and tails.
    """
    d = delivery.get(personality)
    text, speech = beat.event["text"], beat.event["speech_text"]
    key = f"{personality}.{beat.role}"
    lead = tail = ""
    if beat.first:
        if beat.role not in ("example", "worked") or not _ANNOUNCES.search(text):
            lead = _pick(d.leads.get(beat.role) or [], key + ".lead", rng, seen, None, avoid)
    elif intensity >= 3:
        lead = _pick(d.links.get(beat.role) or [], key + ".link", rng, seen, focus_of(beat), avoid)
    if beat.last and intensity >= 2:
        tails = d.tails.get(beat.role) or []
        if mild_language and intensity >= 3:  # 18+ opt-in: now and then, at full intensity
            tails = [*tails, *d.mild_tails.get(beat.role, [])]
        tail = _pick(tails, key + (".tail+" if mild_language else ".tail"), rng, seen, None)
    join = lambda body: " ".join(p for p in (lead, body, tail) if p)  # noqa: E731
    return join(text), join(speech)


# --- Model telling -----------------------------------------------------------------------------
SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "text": {"type": "string"},
        "beats": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"id": {"type": "integer"}, "text": {"type": "string"}},
                "required": ["id", "text"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["text", "beats"],
    "additionalProperties": False,
}


def retellable(beats: list[Beat]) -> list[Beat]:
    return [b for b in beats if b.role in RETELLABLE][:MAX_RETOLD_BEATS]


def performance_prompt(personality_id: str) -> str:
    """How to perform lesson lines in character. The lines themselves go in the user message."""
    examples = "\n".join(
        f"PLAIN: {plain}\nYOU: {told}"
        for plain, told in delivery.RETELLINGS.get(personality_id) or []
    )
    return f"""You are given plain lesson lines. For each one, write how this character would SAY \
it out loud while it is drawn on the board. Rewrite it completely: new sentence structure, the \
character's rhythm, imagery, reactions and humour. Echoing the plain line is a failure.

How this character talks (unrelated topics, for the voice only):
{examples}

In every line:
{delivery.MOVES.get(personality_id, "")}

Every line must still teach its own fact, stated plainly inside the performance:
- keep the lesson's own names (the nucleus is still called the nucleus) and use every word listed \
under "keep" literally;
- no new facts, numbers, marks or technical terms, and nothing from the other lines; keep "not", \
"most", "many" and "both" exactly as they are;
- copy tokens like [[M1]] exactly, once each, in the same order, and write no other maths;
- 1 to 3 sentences, up to twice the original length; never ask the student anything or end with a \
question; plain text, no emoji.

The lines are one continuous telling, in order. A line marked "continues" carries on from the \
line before it: link it with a natural transition ("and then", "now", "next"), never greet, \
restart the story or reuse the catchphrase you just used. Don't pad: no stock reassurance or \
filler that says nothing."""


def performance_lines(beats: list[Beat]) -> list[dict[str, Any]]:
    lines = []
    for i, beat in enumerate(beats):
        text, _ = tokenise(beat.event["text"])
        line: dict[str, Any] = {"id": i, "plain": text, "keep": content_words(text)}
        if not beat.first:
            line["continues"] = True
        lines.append(line)
    return lines


def parse_beats(raw: str) -> dict[int, str]:
    try:
        data = json.loads(raw)
    except (ValueError, TypeError):
        return {}
    items = data.get("beats") if isinstance(data, dict) else None
    out: dict[int, str] = {}
    for item in items if isinstance(items, list) else []:
        if isinstance(item, dict) and isinstance(item.get("text"), str):
            try:
                out[int(item.get("id"))] = item["text"]
            except (TypeError, ValueError):
                continue
    return out


def apply(
    beats: list[Beat],
    personality: str,
    intensity: int,
    rng: Random,
    seen: dict[str, list[int]],
    retold: dict[int, str],
    vocab: set[str],
    forbidden: list[str],
    clean: Any,
    mild_language: bool = False,
) -> int:
    """Voice every beat in place. Returns how many beats use the model's retelling."""
    d = delivery.get(personality)
    candidates = retellable(beats)
    names = label_names(beats)
    used = 0
    starts: set[str] = set()  # how this turn's lines begin so far
    for beat in beats:
        if beat.role not in RETELLABLE:
            _stage(beat, d, intensity)
            starts.add(opener(beat.event["text"]))
            continue
        canonical_text, canonical_speech = beat.event["text"], beat.event["speech_text"]
        i = next((n for n, c in enumerate(candidates) if c is beat), -1)
        text = None
        if i in retold:
            tokens, spans = tokenise(canonical_text)
            candidate = clean(retold[i])
            reason = rejection(tokens, candidate, vocab, forbidden, names, mild_language)
            if reason is None and personality != "professional_teacher":
                reason = "copied the original" if is_copy(tokens, candidate) else None
            if reason is None:
                text = restore(candidate, spans)
                used += 1
            else:
                logger.info("Retelling of beat %d not used: %s", beat.event["beat"], reason)
        if text is not None:
            beat.event["text"] = text
            beat.event["speech_text"] = speech_for(text, canonical_text, canonical_speech)
        else:
            beat.event["text"], beat.event["speech_text"] = wrap_offline(
                beat, personality, intensity, rng, seen, mild_language, starts
            )
        starts.add(opener(beat.event["text"]))
        _stage(beat, d, intensity)
    return used


# Intensity changes how the tutor behaves, not only what it says: how long it holds a dramatic
# pause, how much its voice colours each beat, and how much it acts with its body.
PAUSE_SCALE = {1: 0.4, 2: 1.0, 3: 1.6}
_TEACHING = {"hook", "agenda", "explain", "example", "worked", "remediate", "skipped", "set_up"}
_CALM_GESTURES = {"explain", "point", "write", "listen", "idle", "encourage", "wave"}
_CALMER = {"celebrate": "encourage", "think": "explain"}


def _stage(beat: Beat, d: delivery.Delivery, intensity: int = 2) -> None:
    """Tone of voice, pause and body language for the beat's role, scaled by intensity.

    1 (subtle): teaching beats in a neutral voice, calm gestures only, short pauses.
    2 (expressive): the personality's tones, gestures and pauses.
    3 (full): longer dramatic pauses, plus a beat of suspense inside long explanations, and the
    personality's gesture even on beats that draw (the hand comes off the board to perform).
    """
    event = beat.event
    tone = d.tones.get(beat.role)
    if tone and beat.role != "opening":
        event["tone"] = tone
    if intensity <= 1 and beat.role in _TEACHING:
        event["tone"] = "neutral"
    gesture = d.gestures.get(beat.role)
    drawing = bool(beat.board) and intensity < 3
    if gesture and not drawing and beat.role not in ("opening", "recap"):
        event["gesture"] = gesture  # while drawing, the hand stays on the board
    if intensity <= 1 and event.get("gesture") not in _CALM_GESTURES:
        event["gesture"] = _CALMER.get(str(event.get("gesture")), "explain")
    pause = d.pauses.get(beat.role, 0)
    if not beat.last:
        pause = pause // 3 if intensity >= 3 and beat.role in _TEACHING else 0
    event["pause_after_ms"] = min(2000, round(pause * PAUSE_SCALE.get(intensity, 1.0)))

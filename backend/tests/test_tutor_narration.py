"""Personalities tell the whole turn; the facts never drift.

Covers the offline telling (no model), the checks on model retellings (using false or drifting
lines seen live), and the wiring through the API.
"""

import json
from collections.abc import Iterator
from pathlib import Path
from random import Random
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.domains.instructor.llm import get_model_factory
from app.domains.tutor import delivery, narration, personality, safety
from app.main import create_app
from tests.conftest import make_settings

API = "/api/v1"
SARA = "stu_demo_sara"
BIO = ("topic_cell_structure", "lesson_cell_nucleus_mitochondria")
SLE = ("topic_simultaneous_linear_equations", "lesson_sle_elimination_intro")
PERSONALITIES = list(delivery.DELIVERY)


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    with TestClient(create_app(make_settings(tmp_path))) as c:
        yield c


def start(client: TestClient, lesson: tuple[str, str], pid: str, intensity: int = 3) -> dict:
    r = client.post(
        f"{API}/instructor/sessions",
        json={
            "student_id": SARA,
            "context": {"topic_id": lesson[0], "lesson_id": lesson[1]},
            "preferences": {"personality": pid, "intensity": intensity},
        },
    )
    assert r.status_code == 201, r.text
    return r.json()


def speaks(message: dict[str, Any]) -> list[dict[str, Any]]:
    return [e for e in message["tutor"]["events"] if e["type"] == "speak"]


# --- Offline telling ---------------------------------------------------------------------------
@pytest.mark.parametrize("lesson", [BIO, SLE], ids=["biology", "maths"])
def test_personalities_sound_different_in_most_beats_not_just_the_opening(
    client: TestClient, lesson: tuple[str, str]
) -> None:
    told = {pid: start(client, lesson, pid)["messages"][0] for pid in PERSONALITIES}
    beats = {pid: [e["text"] for e in speaks(m)] for pid, m in told.items()}
    assert len({len(b) for b in beats.values()}) == 1, "same beats, told differently"
    count = len(next(iter(beats.values())))
    different = sum(len({b[i] for b in beats.values()}) == len(PERSONALITIES) for i in range(count))
    assert different >= count * 0.7, f"{different} of {count} beats differ between all five"


@pytest.mark.parametrize("pid", PERSONALITIES)
def test_offline_telling_keeps_every_checked_sentence_and_the_board(
    client: TestClient, pid: str
) -> None:
    message = start(client, BIO, pid)["messages"][0]
    text = message["text"]
    for fact in (
        "The outer line is the cell membrane, which controls what goes in and out.",
        "It's a jelly where most of the cell's chemical reactions happen.",
        "It contains DNA, the genetic material that controls everything the cell does.",
        "They're where aerobic respiration happens, releasing energy from glucose",
    ):
        assert fact in text
    assert not safety.is_unsafe_output(text)
    labels = [p["label"] for a in message["whiteboard_actions"] for p in a.get("parts") or []
              if p.get("label")]  # fmt: skip
    assert labels == ["Cell membrane", "Cytoplasm", "Nucleus", "Mitochondrion"]


CELL_SENTENCES = [
    "Let's draw an animal cell, like one from your muscles.",
    "Inside is the cytoplasm.",
    "This is the nucleus.",
    "And these are mitochondria.",
]


@pytest.mark.parametrize("level", [1, 2, 3])
@pytest.mark.parametrize("pid", PERSONALITIES)
def test_nothing_is_announced_before_the_explanation_sets_it_up(
    client: TestClient, pid: str, level: int
) -> None:
    """Seen live: "Now the cell membrane. No rush at all. Let's draw an animal cell..." named
    the membrane before the cell was even drawn, and padded the line with filler."""
    lines = [e["text"] for e in speaks(start(client, BIO, pid, level)["messages"][0])]
    first = next(t for t in lines if CELL_SENTENCES[0] in t)
    before = first.split(CELL_SENTENCES[0])[0].lower()
    for part in ("membrane", "cytoplasm", "nucleus", "mitochondri"):
        assert part not in before, first
    assert not any("no rush at all" in t.lower() for t in lines)
    for sentence in CELL_SENTENCES[1:]:
        beat = next(t for t in lines if sentence in t)
        if level < 3:  # subtle and expressive: the middle of an explanation is the explanation
            assert beat.startswith(sentence), beat


def test_middle_links_vary_and_never_repeat_in_an_explanation(client: TestClient) -> None:
    for pid in PERSONALITIES:
        lines = [e["text"] for e in speaks(start(client, BIO, pid, 3)["messages"][0])]
        links = [next(t for t in lines if s in t).split(s)[0] for s in CELL_SENTENCES[1:]]
        assert all(links) and len(set(links)) == len(links), (pid, links)


def test_intensity_scales_how_much_personality_shows(client: TestClient) -> None:
    lengths = [
        len(start(client, BIO, "juicy_gossip", level)["messages"][0]["text"]) for level in (1, 2, 3)
    ]
    assert lengths == sorted(lengths) and lengths[0] < lengths[2]


def test_lines_do_not_repeat_within_a_turn_and_speech_matches_text(client: TestClient) -> None:
    for pid in PERSONALITIES:
        message = start(client, BIO, pid)["messages"][0]
        leads = [e["text"].split(". ")[0] for e in speaks(message)]
        assert len(leads) == len(set(leads)), pid
        assert "$" not in message["speech_text"]


def test_delivery_differs_in_tone_gesture_and_pauses() -> None:
    for attribute in ("tones", "gestures"):
        seen = {
            json.dumps(getattr(d, attribute), sort_keys=True) for d in delivery.DELIVERY.values()
        }
        assert len(seen) == len(PERSONALITIES), attribute
    pause = {pid: d.pauses.get("explain", 0) for pid, d in delivery.DELIVERY.items()}
    assert pause["juicy_gossip"] > pause["professional_teacher"] > pause["exam_focused"]
    assert set(delivery.MOVES) == set(delivery.RETELLINGS) == set(PERSONALITIES)


def test_maths_jokes_stay_out_of_biology() -> None:
    for seed in range(60):
        for situation in ("wrong", "wrong_again", "correct"):
            line = personality.line("juicy_gossip", situation, Random(seed), 3, maths=False)
            line += personality.line("playful_savage", situation, Random(seed), 3, maths=False)
            assert not any(w in line.lower() for w in ("equation", "minus", "the y's", " x had"))


# --- Checks on model retellings ----------------------------------------------------------------
VOCAB = narration.vocabulary(
    [], ["nucleus", "mitochondria", "respiration", "energy", "reactions", "instructions", "DNA"]
)


@pytest.mark.parametrize(
    ("plain", "told", "why"),
    [
        (  # seen live on Groq: states the opposite of the fact
            "The nucleus is the manager. Its DNA gives the instructions, but it doesn't release "
            "energy.",
            "The nucleus is the manager, handing out instructions, while the mitochondria, though "
            "it doesn't release energy, keeps the office running.",
            "brought in",
        ),
        (  # seen live: the fact dissolved into the joke
            "It's a jelly where most of the cell's chemical reactions happen.",
            "It's a sticky jelly where all the cell's chemical gossip happens.",
            "dropped",
        ),
        (
            "Most of the cell's chemical reactions happen in this jelly.",
            "All of the cell's chemical reactions happen in this jelly, girl.",
            "amount",
        ),
        (  # seen live: the amount moved onto the joke
            "It's a jelly where most of the cell's chemical reactions happen.",
            "It's the sticky jelly where the cell's chemical reactions throw the most drama.",
            "amount",
        ),
        (  # seen live: the acronym was dropped
            "It contains DNA, the genetic material that controls everything the cell does.",
            "She's the diva holding the genetic material, controlling everything the cell does.",
            "DNA",
        ),
        (
            "The nucleus doesn't release energy for the cell.",
            "The nucleus releases energy for the cell, honestly.",
            "lost a 'not'",
        ),
        (
            "The nucleus gives instructions to the cell.",
            "Girl, the nucleus never gives instructions to the cell.",
            "negated",
        ),
        (
            "Add the equations, so the unknown disappears: [[M1]].",
            "Subtract the equations, and the unknown disappears: [[M1]].",
            "flipped",
        ),
        ("So [[M1]] leaves [[M2]].", "And so [[M2]] leaves [[M1]].", "changed the maths"),
        (
            "So [[M1]] leaves [[M2]] here.",
            "So [[M1]] leaves x = 7 here, babe.",
            "changed the maths",
        ),
        ("There are 30 trillion cells here.", "There are 40 trillion cells here.", "number"),
        (
            "The nucleus gives instructions to the cell.",
            "The nucleus gives instructions to the cell. What do you think?",
            "asked the student",
        ),
        (
            "Name the nucleus and give the reason for the instructions.",
            "Name the nucleus: one mark. Give the reason for the instructions: one mark.",
            "mark allocation",
        ),
        (
            "The nucleus gives instructions to the cell.",
            "The nucleus gives instructions to the cell, you idiot.",
            "unsafe",
        ),
    ],
)
def test_unfaithful_retellings_are_rejected(plain: str, told: str, why: str) -> None:
    reason = narration.rejection(plain, told, VOCAB, [])
    assert reason is not None and why in reason, reason


@pytest.mark.parametrize(
    ("plain", "told"),
    [
        (
            "This is the nucleus. It contains DNA, the genetic material that controls everything "
            "the cell does.",
            "Girl, the nucleus. She's the CEO. She's sitting on all the DNA, the actual genetic "
            "material that controls everything the cell does. Everything.",
        ),
        (
            "When the same unknown has opposite signs, like [[M1]] and [[M2]], add the equations.",
            "Same unknown, opposite signs, [[M1]] on one side and [[M2]] on the other? The "
            "audacity. Add the equations and watch them flatten each other.",
        ),
    ],
)
def test_faithful_retellings_are_accepted(plain: str, told: str) -> None:
    assert narration.rejection(plain, told, VOCAB, []) is None
    assert not narration.is_copy(plain, told)


def test_an_amount_may_move_with_what_it_counts() -> None:
    assert (
        narration.rejection(
            "It's a jelly where most of the cell's chemical reactions happen.",
            "Honestly, the jelly is the party, and most of the chemical reactions in the cell "
            "happen right there.",
            set(),
            [],
        )
        is None
    )


def test_multi_word_diagram_names_stay_whole() -> None:
    reason = narration.rejection(
        "The outer line is the cell membrane, which controls what goes in and out.",
        "The outer membrane is the bouncer: it controls what goes in and out.",
        set(),
        [],
        ["Cell membrane"],
    )
    assert reason == "lost the name 'Cell membrane'"


def test_copies_are_not_counted_as_retellings() -> None:
    plain = "The nucleus is the manager. Its DNA gives the instructions."
    assert narration.is_copy(plain, "The nucleus is the manager; its DNA gives the instructions!")


def test_biology_words_are_not_mistaken_for_insults() -> None:
    plain = "A fat storage cell has few mitochondria, because it isn't very active."
    told = "Get this: the fat storage cell isn't very active, so she has few mitochondria. Few!"
    assert narration.rejection(plain, told, VOCAB, []) is None


def test_speech_spells_initialisms_and_reads_maths_as_words() -> None:
    said = narration.speech_for("The DNA says $2x = 14$!", "The DNA", "The D N A")
    assert said == "The D N A says 2x equals 14!"


# --- Through the API ---------------------------------------------------------------------------
class Performer:
    """A model that retells every line with a signature, except the ones in `bad`."""

    def __init__(self, bad: dict[int, str] | None = None) -> None:
        self.bad = bad or {}
        self.calls: list[dict[str, Any]] = []

    def generate(self, *, system: str, messages: list[dict[str, Any]], **kw: Any) -> str:
        self.calls.append({"system": system, "messages": messages, **kw})
        try:
            lines = json.loads(messages[-1]["content"])["lines"]
        except (ValueError, KeyError, TypeError):
            lines = []
        beats = []
        for line in lines:
            told = (
                f"Girl, wait for it, because I heard something unreal today. {line['plain']} Wild."
            )
            beats.append({"id": line["id"], "text": self.bad.get(line["id"], told)})
        return json.dumps({"text": "Girl, settle in.", "beats": beats})


def model_client(tmp_path: Path, model: Any) -> TestClient:
    app = create_app(make_settings(tmp_path, llm_provider="groq", llm_api_key="test"))
    app.dependency_overrides[get_model_factory] = lambda: lambda _settings: model
    return TestClient(app)


def test_one_model_call_performs_the_whole_turn_and_maths_is_untouched(tmp_path: Path) -> None:
    model = Performer()
    with model_client(tmp_path, model) as client:
        message = start(client, SLE, "juicy_gossip")["messages"][0]
    assert len(model.calls) == 1, "one call per turn keeps within the free-tier budget"
    sent = model.calls[0]["messages"][-1]["content"]
    assert "$" not in sent and "[[M1]]" in sent, "the model never sees the LaTeX"
    assert message["tutor"]["rendered_by"] == "llm"
    assert "$x = 7$, $y = 3$" in message["text"] and "[[M" not in message["text"]
    assert "[[M" not in message["speech_text"]


def test_a_bad_beat_falls_back_alone(tmp_path: Path) -> None:
    lie = "Girl, the mitochondria control everything the cell does with their DNA."
    with model_client(tmp_path, Performer({3: lie})) as client:
        message = start(client, BIO, "juicy_gossip")["messages"][0]
    assert lie not in message["text"]
    assert "It contains DNA, the genetic material that controls everything" in message["text"]
    assert sum("I heard something unreal" in e["text"] for e in speaks(message)) >= 3


def test_an_opening_that_teaches_before_the_lesson_does_is_replaced(tmp_path: Path) -> None:
    class Spoiler(Performer):
        def generate(self, **kw: Any) -> str:
            reply = json.loads(super().generate(**kw))
            return json.dumps({**reply, "text": "The mitochondria release the energy, obviously."})

    with model_client(tmp_path, Spoiler()) as client:
        message = start(client, BIO, "juicy_gossip")["messages"][0]
    assert "obviously" not in message["text"]


def test_questions_are_never_model_written(tmp_path: Path) -> None:
    with model_client(tmp_path, Performer()) as client:
        message = start(client, BIO, "playful_savage")["messages"][0]
    asked = next(e for e in message["tutor"]["events"] if e["type"] == "ask_question")
    assert asked["question"]["prompt"] == (
        "A cell needs more energy for movement. Which organelle helps, and why?"
    )
    assert speaks(message)[-1]["text"].endswith(asked["question"]["prompt"])


def test_a_slow_model_never_holds_up_the_lesson(tmp_path: Path, monkeypatch) -> None:
    import time

    from app.domains.tutor import compose

    class Slow(Performer):
        def generate(self, **kw: Any) -> str:
            time.sleep(2)
            return super().generate(**kw)

    monkeypatch.setattr(compose, "MODEL_BUDGET_S", 0.3)
    with model_client(tmp_path, Slow()) as client:
        t0 = time.monotonic()
        message = start(client, BIO, "juicy_gossip")["messages"][0]
        waited = time.monotonic() - t0
    assert waited < 1.8, "the built-in wording is used once the budget runs out"
    assert message["tutor"]["rendered_by"] == "offline"
    assert "It contains DNA, the genetic material that controls everything" in message["text"]
    assert any(a["type"] == "draw_figure" for a in message["whiteboard_actions"])

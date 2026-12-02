"""Five personalities, five different people, for the whole lesson; the same facts and board.

All five are compared on the same concept, the same wrong answer and the same right answer.
Intensity must change behaviour (pauses, voice colour, gestures, how many character lines), not
only wording. Mild language is an explicit 18+ opt-in, off by default.
"""

import re
from collections.abc import Iterator
from pathlib import Path
from random import Random
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.contracts.tutor import TutorPreferences
from app.domains.tutor import delivery, narration, personality, safety
from app.main import create_app
from tests.conftest import make_settings

API = "/api/v1"
SARA = "stu_demo_sara"
BIO = ("topic_cell_structure", "lesson_cell_nucleus_mitochondria")
PERSONALITIES = list(delivery.DELIVERY)
WRONG = "the nucleus, because it controls the cell"
RIGHT = "many, because they need lots of energy from respiration"


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    with TestClient(create_app(make_settings(tmp_path))) as c:
        yield c


def start(client: TestClient, pid: str, intensity: int = 2, **prefs: Any) -> dict[str, Any]:
    r = client.post(
        f"{API}/instructor/sessions",
        json={
            "student_id": SARA,
            "context": {"topic_id": BIO[0], "lesson_id": BIO[1]},
            "preferences": {"personality": pid, "intensity": intensity, **prefs},
        },
    )
    assert r.status_code == 201, r.text
    return r.json()


def say(client: TestClient, sid: str, text: str) -> dict[str, Any]:
    r = client.post(
        f"{API}/instructor/sessions/{sid}/messages", json={"student_id": SARA, "text": text}
    )
    assert r.status_code == 200, r.text
    return r.json()["instructor_message"]


def lesson(client: TestClient, pid: str, intensity: int = 2, **prefs: Any) -> list[dict]:
    """Opening (the concept), the classic wrong answer, then a right answer."""
    session = start(client, pid, intensity, **prefs)
    sid = session["session_id"]
    return [session["messages"][0], say(client, sid, WRONG), say(client, sid, RIGHT)]


def speaks(message: dict[str, Any]) -> list[dict[str, Any]]:
    return [e for e in message["tutor"]["events"] if e["type"] == "speak"]


def board(message: dict[str, Any]) -> list[dict[str, Any]]:
    return message["whiteboard_actions"]


def own_lines(pid: str) -> set[str]:
    """Every line only this personality says (its reactions, openers, links and tails)."""
    p, d = personality.get(pid), delivery.get(pid)
    pools = [*p.lines.values(), *p.bold_lines.values(), *d.leads.values(), *d.links.values(),
             *d.tails.values()]  # fmt: skip
    lines = {line for pool in pools for line in pool if "{" not in line}
    others = set()
    for other in PERSONALITIES:
        if other != pid:
            q, e = personality.get(other), delivery.get(other)
            for pool in [*q.lines.values(), *q.bold_lines.values(), *e.leads.values(),
                         *e.links.values(), *e.tails.values()]:  # fmt: skip
                others |= set(pool)
    return {line for line in lines if line not in others and len(line) > 12}


def fresh_lesson(folder: Path, pid: str, intensity: int = 2, **prefs: Any) -> list[dict]:
    """The lesson for a new student record, so earlier runs' mastery can't change its path."""
    with TestClient(create_app(make_settings(folder))) as c:
        return lesson(c, pid, intensity, **prefs)


@pytest.fixture(scope="module")
def told(tmp_path_factory: pytest.TempPathFactory) -> dict[str, list[dict]]:
    return {pid: fresh_lesson(tmp_path_factory.mktemp(pid), pid) for pid in PERSONALITIES}


def test_same_concept_wrong_and_right_answer_same_facts_and_board(told: dict) -> None:
    for turn in range(3):
        boards = {pid: board(told[pid][turn]) for pid in PERSONALITIES}
        assert all(b == boards["supportive_friend"] for b in boards.values()), turn
    for pid in PERSONALITIES:
        concept, wrong, right = told[pid]
        assert "It contains DNA, the genetic material that controls everything" in concept["text"]
        assert wrong["tutor"]["assessment"]["verdict"] == "incorrect"
        assert "right that the nucleus controls the cell" in wrong["text"], pid
        assert "it doesn't release energy" in wrong["text"], pid
        assert right["tutor"]["assessment"]["verdict"] == "correct"


@pytest.mark.parametrize("turn", [0, 1, 2], ids=["concept", "wrong_answer", "right_answer"])
def test_every_personality_sounds_like_itself_and_nobody_else(told: dict, turn: int) -> None:
    reactions = {pid: speaks(told[pid][turn])[0]["text"] for pid in PERSONALITIES}
    assert len(set(reactions.values())) == len(PERSONALITIES), reactions
    for pid in PERSONALITIES:
        text = told[pid][turn]["text"]
        mine = [line for line in own_lines(pid) if line in text]
        assert mine, f"{pid} says none of its own lines in turn {turn}"
        for other in PERSONALITIES:
            if other != pid:
                assert not [line for line in own_lines(other) if line in text], (pid, other)


def test_voice_and_body_language_differ_on_the_wrong_answer(told: dict) -> None:
    def staging(pid: str) -> tuple:
        return tuple((e["tone"], e["gesture"], e["pause_after_ms"]) for e in speaks(told[pid][1]))

    assert len({staging(pid) for pid in PERSONALITIES}) == len(PERSONALITIES)


def test_juicy_tea_keeps_the_gossip_story_going_across_the_lesson(told: dict) -> None:
    gossip = re.compile(r"\b(girl|honey|tea|spill|rumou?r|twist|scandal|drama|story|episode|"
                        r"theory|dish|gossip|iconic|receipts|leak|detective|exposed|finale)\w*",
                        re.I)  # fmt: skip
    for message in told["juicy_gossip"]:
        for beat in speaks(message)[:1] + speaks(message)[-1:]:  # reaction and sign-off
            assert gossip.search(beat["text"]), beat["text"]


# --- Intensity changes behaviour -----------------------------------------------------------------
@pytest.mark.parametrize("pid", ["juicy_gossip", "playful_savage", "supportive_friend"])
def test_intensity_changes_pauses_tone_gestures_and_character_lines(
    tmp_path: Path, pid: str
) -> None:
    turns = {level: fresh_lesson(tmp_path / str(level), pid, level)[:2] for level in (1, 2, 3)}

    def pauses(level: int) -> int:
        return sum(e["pause_after_ms"] for m in turns[level] for e in speaks(m))

    assert pauses(1) < pauses(2) < pauses(3)

    subtle = [e for m in turns[1] for e in speaks(m)]
    assert not {e["gesture"] for e in subtle} & {"celebrate", "think"}
    concept_beats = [e for e in speaks(turns[1][0]) if "cell membrane" in e["text"]]
    assert concept_beats and all(e["tone"] == "neutral" for e in concept_beats)

    full = speaks(turns[3][0])
    middle = [e for e in full if "This is the nucleus." in e["text"]]
    assert middle[0]["pause_after_ms"] > 0, "a beat of suspense inside the explanation"
    assert not middle[0]["text"].startswith("This is the nucleus."), "full: a link line"
    plain = [e for e in speaks(turns[1][0]) if "This is the nucleus." in e["text"]]
    assert plain[0]["text"].startswith("This is the nucleus."), "subtle: the explanation itself"

    words = [len(" ".join(e["text"] for m in turns[lv] for e in speaks(m)).split())
             for lv in (1, 2, 3)]  # fmt: skip
    assert words[0] < words[2]


def test_intensity_one_picks_the_plainest_question_lead() -> None:
    for pid in PERSONALITIES:
        leads = delivery.get(pid).leads["ask"]
        assert narration.lead_in(pid, "ask", Random(1), {}, 1) == min(leads, key=len)


def test_model_prompt_describes_behaviour_per_intensity() -> None:
    prompts = [
        personality.style_prompt(TutorPreferences(personality="juicy_gossip", intensity=n), None)
        for n in (1, 2, 3)
    ]
    assert "subtle" in prompts[0] and "expressive" in prompts[1] and "full" in prompts[2]
    assert "queen called the nucleus" in prompts[0]


# --- Mild language: 18+ opt-in, off by default ---------------------------------------------------
def test_school_safe_by_default(client: TestClient) -> None:
    assert TutorPreferences().mild_language is False
    catalog = client.get(f"{API}/instructor/tutor/catalog").json()
    assert catalog["default_preferences"]["mild_language"] is False
    for pid in ("playful_savage", "juicy_gossip"):
        for _ in range(3):
            for message in lesson(client, pid, 3):
                assert not safety.MILD.search(message["text"]), message["text"]
    for seed in range(80):
        for situation in ("wrong", "wrong_again", "correct"):
            for pid in PERSONALITIES:
                assert not safety.MILD.search(personality.line(pid, situation, Random(seed), 3))


def test_opted_in_mild_language_is_occasional_and_never_at_the_student() -> None:
    said = {personality.line("playful_savage", "wrong", Random(s), 3, mild=True)
            for s in range(60)}  # fmt: skip
    mild = [line for line in said if safety.MILD.search(line)]
    assert mild and len(mild) < len(said), "occasional, not every line"
    pools = [p.mild_lines for p in map(personality.get, PERSONALITIES)]
    pools += [d.mild_tails for d in delivery.DELIVERY.values()]
    for pool in pools:
        for line in (x for lines in pool.values() for x in lines):
            assert safety.MILD.search(line), line
            assert not safety.is_unsafe_output(line, mild_language=True), line
            assert safety.is_unsafe_output(line), "blocked without the opt-in"
    assert personality.line("playful_savage", "wrong", Random(1), 1, mild=True) == (
        personality.line("playful_savage", "wrong", Random(1), 1)
    ), "intensity 1 stays clean"


@pytest.mark.parametrize(
    "text",
    [
        "Damn, you really don't get this.",
        "Your answer is crap.",
        "What the fuck was that?",
        "That was stupid.",
        "You're so slow, hell.",
    ],
)
def test_strong_or_personal_language_stays_blocked_even_when_opted_in(text: str) -> None:
    assert safety.is_unsafe_output(text, mild_language=True)


def test_retelling_with_mild_language_needs_the_opt_in() -> None:
    plain = "The mitochondria release energy by respiration."
    told = "Damn, the mitochondria are wild: they release energy by respiration, nonstop."
    vocab = narration.vocabulary([], ["mitochondria", "respiration", "energy"])
    assert narration.rejection(plain, told, vocab, []) == "unsafe wording"
    assert narration.rejection(plain, told, vocab, [], None, mild_language=True) is None


def test_the_opt_in_is_a_preference_that_reaches_the_model_prompt(client: TestClient) -> None:
    session = start(client, "playful_savage", 3, mild_language=True)
    assert session["tutor"]["preferences"]["mild_language"] is True
    r = client.patch(
        f"{API}/instructor/sessions/{session['session_id']}/tutor",
        json={"student_id": SARA, "mild_language": False},
    )
    assert r.status_code == 200, r.text
    assert r.json()["preferences"]["mild_language"] is False
    on = TutorPreferences(personality="playful_savage", mild_language=True)
    assert "opted in to mild language" in personality.style_prompt(on, None)
    off = personality.style_prompt(TutorPreferences(personality="playful_savage"), None)
    assert "No swearing" in off and "opted in" not in off


def test_a_catchphrase_is_not_said_twice_in_one_turn(client) -> None:
    import re

    for _ in range(12):  # lines are picked at random: try many turns
        session = start(client, "juicy_gossip")
        reply = say(client, session["session_id"], "the nucleus, because it controls the cell")
        starts = [
            " ".join(re.findall(r"[a-z']+", e["text"].lower())[:2])
            for e in reply["tutor"]["events"]
            if e["type"] == "speak"
        ]
        assert len(starts) == len(set(starts)), starts

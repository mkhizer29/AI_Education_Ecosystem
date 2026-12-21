"""Contract checks: fixtures validate, use seeded IDs, and OpenAPI is up to date."""

import inspect
import json
from pathlib import Path

import pytest
from pydantic import BaseModel

from app.contracts import (
    common,
    coverage,
    curriculum,
    instructor,
    learning,
    library,
    ops,
    practice,
    teacher,
    tutor,
)
from app.core.config import REPO_ROOT
from app.db.seed import load_seed_files, validate_references
from app.scripts.export_openapi import OPENAPI_PATH, build_openapi, render

FIXTURE_DIR = REPO_ROOT / "contracts" / "fixtures"
FIXTURES = sorted(FIXTURE_DIR.rglob("*.json"))

CONTRACTS: dict[str, type[BaseModel]] = {
    name: obj
    for module in (
        common,
        curriculum,
        instructor,
        practice,
        teacher,
        library,
        coverage,
        ops,
        learning,
        tutor,
    )
    for name, obj in inspect.getmembers(module, inspect.isclass)
    if issubclass(obj, BaseModel) and obj.__module__ == module.__name__
}


def _seeded_ids() -> set[str]:
    identities, cur = load_seed_files()
    ids = {p.user_id for p in [*identities.teachers, *identities.students]}
    ids |= {c.class_id for c in identities.classes}
    ids |= {b.board_id for b in cur.boards} | {q.qualification_id for q in cur.qualifications}
    ids |= {s.subject_id for s in cur.subjects} | {t.topic_id for t in cur.topics}
    ids |= {o.objective_id for o in cur.objectives} | {c.concept_id for c in cur.concepts}
    ids |= {m.misconception_id for m in cur.misconceptions}
    ids |= {x.lesson_id for x in cur.lessons} | {q.question_id for q in cur.questions}
    return ids


# Prefixes of IDs that must come from seed data (runtime IDs like att_/rec_ are free-form).
SEEDED_PREFIXES = (
    "stu_", "tch_", "cls_", "board_", "qual_", "subj_",
    "topic_", "obj_", "concept_", "misc_", "lesson_", "q_",
)  # fmt: skip


def _walk_ids(value, key: str = ""):
    if isinstance(value, dict):
        for k, v in value.items():
            yield from _walk_ids(v, k)
    elif isinstance(value, list):
        for item in value:
            yield from _walk_ids(item, key)
    elif isinstance(value, str) and (key.endswith("_id") or key.endswith("_ids")):
        yield value


def test_fixtures_exist() -> None:
    assert len(FIXTURES) >= 20


@pytest.mark.parametrize("path", FIXTURES, ids=lambda p: p.relative_to(FIXTURE_DIR).as_posix())
def test_fixture_matches_contract(path: Path) -> None:
    doc = json.loads(path.read_text(encoding="utf-8"))
    assert set(doc) == {"contract", "description", "example"}, "fixture envelope keys"
    model = CONTRACTS.get(doc["contract"])
    assert model is not None, f"Unknown contract '{doc['contract']}'"
    model.model_validate(doc["example"])


@pytest.mark.parametrize("path", FIXTURES, ids=lambda p: p.relative_to(FIXTURE_DIR).as_posix())
def test_fixture_uses_seeded_ids(path: Path) -> None:
    example = json.loads(path.read_text(encoding="utf-8"))["example"]
    known = _seeded_ids()
    unknown = [v for v in _walk_ids(example) if v.startswith(SEEDED_PREFIXES) and v not in known]
    assert not unknown, f"IDs not present in backend/seed: {unknown}"


def test_seed_files_are_valid() -> None:
    identities, cur = load_seed_files()  # raises on broken references
    assert cur.topics and cur.questions and identities.classes


def test_openapi_snapshot_is_current() -> None:
    committed = OPENAPI_PATH.read_text(encoding="utf-8") if OPENAPI_PATH.exists() else ""
    assert committed == render(build_openapi()), (
        "contracts/openapi.json is out of date. Run `npm run contracts:sync` from the repo root "
        "and commit the regenerated files."
    )


def test_seed_rejects_prerequisite_cycles() -> None:
    identities, cur = load_seed_files()
    concepts = {c.concept_id: c for c in cur.concepts}
    looped = concepts["concept_leq_inverse_operations"].model_copy(
        update={"prerequisite_concept_ids": ["concept_sle_back_substitution"]}
    )
    broken = cur.model_copy(
        update={
            "concepts": [looped if c is concepts[looped.concept_id] else c for c in cur.concepts]
        }
    )
    with pytest.raises(ValueError, match="prerequisite cycle"):
        validate_references(identities, broken)


def test_seed_rejects_given_equations_the_answer_does_not_solve() -> None:
    identities, cur = load_seed_files()
    q = cur.questions[0]
    bad = q.model_copy(
        update={"reference": q.reference.model_copy(update={"given_equations": ["x + y = 100"]})}
    )
    with pytest.raises(ValueError, match="given_equations"):
        validate_references(identities, cur.model_copy(update={"questions": [bad]}))


def test_seed_rejects_duplicate_prerequisites() -> None:
    identities, cur = load_seed_files()
    doubled = [
        c.model_copy(update={"prerequisite_concept_ids": c.prerequisite_concept_ids * 2})
        if c.prerequisite_concept_ids
        else c
        for c in cur.concepts
    ]
    with pytest.raises(ValueError, match="duplicate prerequisite"):
        validate_references(identities, cur.model_copy(update={"concepts": doubled}))


def test_seed_requires_given_equations() -> None:
    identities, cur = load_seed_files()
    q = cur.questions[0]
    bare = q.model_copy(
        update={"reference": q.reference.model_copy(update={"given_equations": []})}
    )
    with pytest.raises(ValueError, match="given_equations"):
        validate_references(identities, cur.model_copy(update={"questions": [bare]}))

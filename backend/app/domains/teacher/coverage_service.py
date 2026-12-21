"""Lesson plans and coverage reports: storage, jobs and access (T03, FYP-46). Owner: Khizer.

- The plan is the teacher's saved objectives, else the objectives of the recording's topic.
- A report is generated on request, in the background, and stored. Reading never calls the AI.
- If the plan or the translated transcript changes later, the stored report is returned with
  `stale: true` until it is made again. A failed run keeps the previous report.
- No database transaction is open while the AI runs. Background work is in-process:
  `recover_interrupted` (startup) marks lost jobs failed.
- Only the owning teacher can read or change anything; others get the same 404 as a missing item.
"""

import hashlib
import json
import logging
from collections.abc import Callable

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.contracts.common import ErrorInfo
from app.contracts.coverage import (
    LessonCoverage,
    LessonCoverageReport,
    PlannedObjective,
    RecordingLessonPlan,
    UpdateLessonPlanRequest,
)
from app.core.errors import AppError, not_found
from app.db.base import utcnow
from app.db.models import (
    ConceptRow,
    LearningObjectiveRow,
    LessonCoverageRow,
    LessonPlanRow,
    QuestionRow,
    RecordingRow,
)
from app.domains.teacher import coverage_analysis, transcription_service
from app.domains.teacher.coverage_analysis import CoverageInput
from app.domains.teacher.feedback_service import load_lines
from app.domains.teacher.providers import ProcessingProviders, ProviderError
from app.domains.teacher.qa_service import ready_views
from app.domains.teacher.recording_service import as_utc

logger = logging.getLogger("app.teacher.coverage")


def _owned_recording(db: Session, recording_id: str, teacher_id: str) -> RecordingRow:
    row = db.get(RecordingRow, recording_id)
    if row is None or row.teacher_id != teacher_id:
        raise not_found("Recording", recording_id)
    return row


# --- Plan --------------------------------------------------------------------------------------


def _keyed(items: list[tuple[str | None, str]]) -> list[PlannedObjective]:
    return [
        PlannedObjective(key=f"O{i}", objective_id=objective_id, text=text)
        for i, (objective_id, text) in enumerate(items, start=1)
    ]


def load_plan(db: Session, recording: RecordingRow) -> RecordingLessonPlan:
    saved = db.get(LessonPlanRow, recording.id)
    if saved is not None:
        return RecordingLessonPlan(
            recording_id=recording.id,
            source="teacher",
            objectives=_keyed([(o["objective_id"], o["text"]) for o in saved.objectives]),
            updated_at=as_utc(saved.updated_at),
        )
    rows = (
        db.scalars(
            select(LearningObjectiveRow)
            .where(LearningObjectiveRow.topic_id == recording.topic_id)
            .order_by(LearningObjectiveRow.id)
        ).all()
        if recording.topic_id
        else []
    )
    return RecordingLessonPlan(
        recording_id=recording.id,
        source="topic" if rows else "none",
        objectives=_keyed([(o.id, o.description) for o in rows]),
    )


def _plan_error(index: int, message: str) -> AppError:
    return AppError(
        422,
        "validation_error",
        message,
        {"errors": [{"loc": ["body", "objectives", index], "msg": message, "type": "value_error"}]},
    )


def get_plan(db: Session, recording_id: str, teacher_id: str) -> RecordingLessonPlan:
    return load_plan(db, _owned_recording(db, recording_id, teacher_id))


def update_plan(
    db: Session, recording_id: str, body: UpdateLessonPlanRequest
) -> RecordingLessonPlan:
    recording = _owned_recording(db, recording_id, body.teacher_id)
    objectives: list[dict[str, str | None]] = []
    seen: set[str] = set()
    for i, item in enumerate(body.objectives):
        text = " ".join((item.text or "").split())
        if bool(item.objective_id) == bool(text):
            raise _plan_error(i, "Give either a curriculum objective or your own words.")
        if item.objective_id:
            row = db.get(LearningObjectiveRow, item.objective_id)
            if row is None:
                raise _plan_error(i, f"Objective '{item.objective_id}' was not found.")
            text = row.description
        identity = item.objective_id or text.lower()
        if identity in seen:
            raise _plan_error(i, "This objective is already in the plan.")
        seen.add(identity)
        objectives.append({"objective_id": item.objective_id, "text": text})
    saved = db.get(LessonPlanRow, recording_id)
    if not objectives:
        if saved is not None:
            db.delete(saved)
    elif saved is None:
        db.add(LessonPlanRow(recording_id=recording_id, objectives=objectives))
    else:
        saved.objectives = objectives
        saved.updated_at = utcnow()
    db.commit()
    return load_plan(db, recording)


def _fingerprint(db: Session, plan: RecordingLessonPlan) -> str:
    """Changes when the plan changes, or when a translated transcript view becomes available."""
    views = {m: len(v) for m, v in sorted(ready_views(db, plan.recording_id).items())}
    content = [plan.source, [[o.objective_id, o.text] for o in plan.objectives], views]
    return hashlib.sha256(json.dumps(content).encode()).hexdigest()


# --- Reading -----------------------------------------------------------------------------------


def _to_contract(
    db: Session, recording: RecordingRow, plan: RecordingLessonPlan, row: LessonCoverageRow | None
) -> LessonCoverage:
    report = LessonCoverageReport.model_validate(row.report) if row and row.report else None
    return LessonCoverage(
        recording_id=recording.id,
        status=row.status if row else "not_generated",
        error=ErrorInfo(code=row.error_code, message=row.error_message or "")
        if row and row.error_code
        else None,
        plan=plan,
        stale=report is not None and row is not None and row.plan_hash != _fingerprint(db, plan),
        report=report,
    )


def get_coverage(db: Session, recording_id: str, teacher_id: str) -> LessonCoverage:
    recording = _owned_recording(db, recording_id, teacher_id)
    return _to_contract(
        db, recording, load_plan(db, recording), db.get(LessonCoverageRow, recording_id)
    )


# --- Generating --------------------------------------------------------------------------------


def _conflict(reason: str, message: str, status: str) -> AppError:
    return AppError(409, "conflict", message, {"status": status, "reason": reason})


def start_generation(
    db: Session, providers: ProcessingProviders, recording_id: str, teacher_id: str
) -> tuple[LessonCoverage, bool]:
    """Claim the job. Returns (current state, whether a job must be started).

    A stored report for the current plan is returned as it is: no second AI run.
    """
    recording = _owned_recording(db, recording_id, teacher_id)
    if recording.status != "ready":
        raise _conflict(
            "not_ready",
            "Process this recording first, then compare it with your plan.",
            recording.status,
        )
    if not transcription_service.has_transcript(db, recording_id):
        raise _conflict("no_transcript", "This recording has no usable transcript.", "ready")
    plan = load_plan(db, recording)
    row = db.get(LessonCoverageRow, recording_id)
    current = row is not None and row.plan_hash == _fingerprint(db, plan)
    if row is not None and row.status == "ready" and current:
        return _to_contract(db, recording, plan, row), False
    providers.check_llm()
    if row is None:
        db.add(LessonCoverageRow(recording_id=recording_id, status="failed"))
        try:
            db.flush()
        except IntegrityError:  # another request created it first; only one can claim it below
            db.rollback()
    claimed = db.execute(
        update(LessonCoverageRow)
        .where(
            LessonCoverageRow.recording_id == recording_id,
            LessonCoverageRow.status != "generating",
        )
        .values(status="generating", error_code=None, error_message=None, updated_at=utcnow())
    ).rowcount
    db.commit()
    if claimed != 1:
        raise _conflict("already_generating", "This report is already being made.", "generating")
    row = db.get(LessonCoverageRow, recording_id, populate_existing=True)
    return _to_contract(db, recording, plan, row), True


def _load_input(db: Session, recording: RecordingRow, plan: RecordingLessonPlan) -> CoverageInput:
    concepts: dict[str, str] = {}
    if recording.topic_id:
        rows = db.scalars(
            select(ConceptRow)
            .where(ConceptRow.topic_id == recording.topic_id)
            .order_by(ConceptRow.id)
        )
        concepts = {c.id: f"{c.name}. {c.description}" for c in rows}
    wanted = {o.objective_id for o in plan.objectives if o.objective_id}
    questions: dict[str, list[str]] = {}
    for q in db.scalars(select(QuestionRow).order_by(QuestionRow.position, QuestionRow.id)):
        for objective_id in wanted.intersection(q.objective_ids or []):
            questions.setdefault(objective_id, []).append(q.id)
    return CoverageInput(
        recording_id=recording.id,
        title=recording.title,
        lines=load_lines(db, recording.id),
        objectives=plan.objectives,
        plan_source=plan.source,
        concepts=concepts,
        questions=questions,
    )


def run_generation(
    session_factory: Callable[[], Session], providers: ProcessingProviders, recording_id: str
) -> None:
    """Background job. Never raises: every outcome is persisted."""
    try:
        with session_factory() as db:
            recording = db.get(RecordingRow, recording_id)
            if recording is None:
                return
            plan = load_plan(db, recording)
            data = _load_input(db, recording, plan)
            plan_hash = _fingerprint(db, plan)
        report = coverage_analysis.analyse(providers.llm(), data)  # no session is open here
        with session_factory() as db:
            db.execute(
                update(LessonCoverageRow)
                .where(LessonCoverageRow.recording_id == recording_id)
                .values(
                    status="ready",
                    error_code=None,
                    error_message=None,
                    plan_hash=plan_hash,
                    report=report.model_dump(mode="json"),
                    updated_at=utcnow(),
                )
            )
            db.commit()
        logger.info("Coverage for %s: %d events", recording_id, len(report.events))
    except ProviderError as exc:
        code = "rate_limited" if exc.kind == "rate_limited" else "analysis_failed"
        _fail(session_factory, recording_id, code, exc.message)
    except AppError as exc:  # e.g. provider became unconfigured
        _fail(session_factory, recording_id, "analysis_failed", exc.message)
    except Exception:
        logger.exception("Unexpected error in coverage for %s", recording_id)
        _fail(
            session_factory,
            recording_id,
            "analysis_failed",
            "An unexpected error occurred. Try again.",
        )


def _fail(session_factory: Callable[[], Session], recording_id: str, code: str, message: str):
    logger.warning("Coverage for %s failed: %s", recording_id, code)
    with session_factory() as db:
        db.execute(
            update(LessonCoverageRow)
            .where(LessonCoverageRow.recording_id == recording_id)
            .values(status="failed", error_code=code, error_message=message, updated_at=utcnow())
        )
        db.commit()


def recover_interrupted(session_factory: Callable[[], Session]) -> int:
    with session_factory() as db:
        count = db.execute(
            update(LessonCoverageRow)
            .where(LessonCoverageRow.status == "generating")
            .values(
                status="failed",
                error_code="interrupted",
                error_message="The server restarted while this report was being made. Try again.",
                updated_at=utcnow(),
            )
        ).rowcount
        db.commit()
    if count:
        logger.warning("Marked %d coverage job(s) interrupted", count)
    return count

"""Teacher-linked paper assignments and remediation (E07, FYP-34). Owner: Khizer.

A teacher assigns a published paper, or a segment of its questions, to students in their own
class (C01–C04 permissions: the class must be theirs and the students enrolled). Each student
gets one assignment row. Opening it from the student workspace starts (or reopens) an attempt in
the assigned mode and settings, linked to the assignment, so its status follows the attempt:
assigned → in_progress → submitted. Marking (E06) is limited to the segment.

The teacher's review shows each assigned question's answer, latest step check (E03), the hints
the student saw (E04) and the marks (E06, marked automatically once submitted). Weaknesses are
the misconceptions the checks matched, most frequent first. From there the teacher can set
targeted revision: a P15 revision assignment of original practice questions in the paper's
topic (those that exercise the weakness first), which the student then works through with the
AI-guided practice (P05).
"""

import logging
from collections import Counter

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.contracts.learning import (
    AssignmentTarget,
    CreateRevisionAssignmentRequest,
    RevisionAssignment,
)
from app.contracts.papers import (
    AssignmentQuestionReview,
    AssignmentScore,
    CreatePaperAssignmentRequest,
    CreatePaperRemediationRequest,
    PaperAssignment,
    PaperAssignmentList,
    PaperAssignmentReview,
    PaperSession,
    PaperSessionSettings,
    PaperWeakness,
    RequestPaperMarking,
    StartPaperSessionRequest,
)
from app.core.errors import AppError, not_found
from app.db.base import new_id, utcnow
from app.db.models import (
    ClassRow,
    EnrollmentRow,
    PaperAnalysisRow,
    PaperAssignmentRow,
    PaperHintRow,
    PaperMarkingRow,
    PaperQuestionRow,
    PaperRow,
    PaperSessionRow,
    QuestionRow,
    UserRow,
)
from app.domains.learning import progress_service
from app.domains.papers import analysis_service, hint_service, marking_service, service
from app.domains.teacher.recording_service import as_utc

logger = logging.getLogger("app.papers.assignments")


def _bad_request(message: str, **details) -> AppError:
    return AppError(400, "bad_request", message, details or None)


def _conflict(message: str, reason: str, **details) -> AppError:
    return AppError(409, "conflict", message, {"reason": reason, **details})


def _questions(db: Session, paper_id: str) -> list[PaperQuestionRow]:
    return list(
        db.scalars(
            select(PaperQuestionRow)
            .where(PaperQuestionRow.paper_id == paper_id)
            .order_by(PaperQuestionRow.position)
        ).all()
    )


def _segment(db: Session, row: PaperAssignmentRow) -> list[PaperQuestionRow]:
    questions = _questions(db, row.paper_id)
    if not row.question_ids:
        return questions
    chosen = set(row.question_ids)
    return [q for q in questions if q.id in chosen]


def segment_ids(db: Session, session_id: str) -> set[str] | None:
    """The assigned questions of an attempt, or None when it isn't a segment assignment."""
    row = db.scalars(
        select(PaperAssignmentRow).where(PaperAssignmentRow.session_id == session_id)
    ).first()
    return set(row.question_ids) if row is not None and row.question_ids else None


def for_session(db: Session, session_id: str) -> PaperAssignmentRow | None:
    return db.scalars(
        select(PaperAssignmentRow).where(PaperAssignmentRow.session_id == session_id)
    ).first()


def _settings(row: PaperAssignmentRow) -> PaperSessionSettings:
    if row.mode == "exam":
        return PaperSessionSettings(hints_allowed=False, instant_feedback=False)
    return PaperSessionSettings(**(row.settings or {}))


def _contract(db: Session, row: PaperAssignmentRow) -> PaperAssignment:
    paper = db.get(PaperRow, row.paper_id)
    segment = _segment(db, row)
    session = db.get(PaperSessionRow, row.session_id) if row.session_id else None
    if session is not None:
        service._expire(db, session)
    score = None
    if session is not None and session.status == "submitted":
        latest = db.scalars(
            select(PaperMarkingRow)
            .where(PaperMarkingRow.session_id == session.id)
            .order_by(PaperMarkingRow.created_at.desc(), PaperMarkingRow.id.desc())
        ).first()
        if latest is not None:
            score = AssignmentScore(
                awarded=latest.result["total_awarded"],
                marked=latest.result["total_marked"],
                needs_review=latest.result["needs_review_count"],
            )
    return PaperAssignment(
        assignment_id=row.id,
        teacher_id=row.teacher_id,
        class_id=row.class_id,
        student_id=row.student_id,
        paper_id=row.paper_id,
        paper_title=paper.title if paper else row.paper_id,
        paper_series=paper.series if paper else "",
        paper_question_ids=[q.id for q in segment],
        question_numbers=[q.number for q in segment],
        whole_paper=not row.question_ids,
        mode=row.mode,
        settings=_settings(row),
        note=row.note,
        due_at=as_utc(row.due_at) if row.due_at else None,
        status="assigned" if session is None else session.status,
        session_id=row.session_id,
        submitted_at=as_utc(session.submitted_at) if session and session.submitted_at else None,
        score=score,
        created_at=as_utc(row.created_at),
    )


# --- Teacher: assign -----------------------------------------------------------------------------


def create_assignments(db: Session, body: CreatePaperAssignmentRequest) -> PaperAssignmentList:
    teacher = db.get(UserRow, body.teacher_id)
    if teacher is None or teacher.role != "teacher":
        raise not_found("Teacher", body.teacher_id)
    cls = db.get(ClassRow, body.class_id)
    if cls is None:
        raise not_found("Class", body.class_id)
    if cls.teacher_id != body.teacher_id:
        raise AppError(
            403,
            "forbidden",
            "Teachers can only assign papers to their own classes.",
            {"class_id": cls.id},
        )
    paper = service.viewable(db, body.paper_id, None)  # published (rights cleared) only
    on_paper = {q.id for q in _questions(db, paper.id)}
    chosen = list(dict.fromkeys(body.paper_question_ids))
    missing = [q for q in chosen if q not in on_paper]
    if missing:
        raise _bad_request("Every question must be on the paper.", paper_question_ids=missing)
    if body.mode == "exam" and not paper.duration_minutes:
        raise _conflict(
            "This paper has no time limit, so it can't be set as an exam.", "no_time_limit"
        )
    if body.mode == "exam" and chosen and len(chosen) != len(on_paper):
        raise _bad_request("A timed exam is the whole paper: leave the questions empty.")
    student_ids = list(dict.fromkeys(body.student_ids))
    enrolled = set(
        db.scalars(
            select(EnrollmentRow.student_id).where(EnrollmentRow.class_id == body.class_id)
        ).all()
    )
    outside = [s for s in student_ids if s not in enrolled]
    if outside:
        raise _bad_request("Every student must be enrolled in the class.", student_ids=outside)
    settings = (body.settings or PaperSessionSettings()) if body.mode == "guided" else None
    now = utcnow()
    rows = [
        PaperAssignmentRow(
            id=new_id("pas"),
            teacher_id=body.teacher_id,
            class_id=body.class_id,
            student_id=student_id,
            paper_id=paper.id,
            question_ids=chosen if len(chosen) != len(on_paper) else [],
            mode=body.mode,
            settings=settings.model_dump() if settings else {},
            note=body.note,
            due_at=body.due_at,
            remediation_ids=[],
            created_at=now,
        )
        for student_id in student_ids
    ]
    db.add_all(rows)
    db.commit()
    logger.info(
        "paper.assigned teacher=%s class=%s paper=%s students=%d",
        body.teacher_id,
        body.class_id,
        paper.id,
        len(rows),
    )
    return PaperAssignmentList(assignments=[_contract(db, r) for r in rows])


def list_assignments(
    db: Session, *, teacher_id: str | None, student_id: str | None, class_id: str | None
) -> PaperAssignmentList:
    if teacher_id is None and student_id is None and class_id is None:
        raise _bad_request("Filter by at least one of teacher_id, student_id or class_id.")
    query = select(PaperAssignmentRow)
    if teacher_id is not None:
        query = query.where(PaperAssignmentRow.teacher_id == teacher_id)
    if student_id is not None:
        query = query.where(PaperAssignmentRow.student_id == student_id)
    if class_id is not None:
        query = query.where(PaperAssignmentRow.class_id == class_id)
    rows = db.scalars(
        query.order_by(PaperAssignmentRow.created_at.desc(), PaperAssignmentRow.id)
    ).all()
    return PaperAssignmentList(assignments=[_contract(db, r) for r in rows])


def _owned(
    db: Session,
    assignment_id: str,
    *,
    teacher_id: str | None = None,
    student_id: str | None = None,
) -> PaperAssignmentRow:
    row = db.get(PaperAssignmentRow, assignment_id)
    if (
        row is None
        or (teacher_id is not None and row.teacher_id != teacher_id)
        or (student_id is not None and row.student_id != student_id)
        or (teacher_id is None and student_id is None)
    ):
        raise not_found("Paper assignment", assignment_id)
    return row


def get_assignment(
    db: Session, assignment_id: str, *, teacher_id: str | None, student_id: str | None
) -> PaperAssignment:
    return _contract(db, _owned(db, assignment_id, teacher_id=teacher_id, student_id=student_id))


# --- Student: open the assigned attempt ----------------------------------------------------------


def open_attempt(
    db: Session, paper: PaperRow, body: StartPaperSessionRequest
) -> tuple[PaperSession, bool]:
    row = _owned(db, body.assignment_id or "", student_id=body.student_id)
    if row.paper_id != paper.id:
        raise _bad_request("That assignment is for a different paper.", paper_id=row.paper_id)
    if row.session_id is not None:  # reopen the same attempt (in progress or for review)
        session = service.owned_session(db, row.session_id, body.student_id)
        return service._session_contract(db, session), False
    latest = service._open_sessions(db, paper.id, body.student_id, row.mode)
    if latest is not None:
        service._expire(db, latest)
    if latest is not None and latest.status == "in_progress":
        other = for_session(db, latest.id)
        if other is not None:
            raise _conflict(
                "Finish or submit your other assignment on this paper first.",
                "other_attempt_open",
                assignment_id=other.id,
            )
        # One unfinished attempt per mode: the open one becomes the assigned attempt.
        if row.mode == "guided":
            latest.settings = _settings(row).model_dump()
        row.session_id = latest.id
        db.commit()
        return service._session_contract(db, latest), False
    session, created = service.start_session(
        db,
        paper.id,
        StartPaperSessionRequest(
            student_id=body.student_id,
            mode=row.mode,
            new_attempt=True,
            settings=_settings(row) if row.mode == "guided" else None,
        ),
    )
    row.session_id = session.session_id
    db.commit()
    logger.info("paper.assignment_opened assignment=%s session=%s", row.id, session.session_id)
    fresh = db.get(PaperSessionRow, session.session_id)
    return service._session_contract(db, fresh), created


# --- Teacher: review and remediation -------------------------------------------------------------


def _weaknesses(db: Session, session_id: str, numbers: dict[str, str]) -> list[PaperWeakness]:
    counts: Counter[str] = Counter()
    labels: dict[str, str] = {}
    where: dict[str, set[str]] = {}
    rows = db.scalars(
        select(PaperAnalysisRow).where(PaperAnalysisRow.session_id == session_id)
    ).all()
    for analysis in rows:
        if analysis.paper_question_id not in numbers:
            continue
        for step in analysis.result.get("steps") or []:
            found = step.get("misconception")
            if not found:
                continue
            mid = found["misconception_id"]
            counts[mid] += 1
            labels[mid] = found["label"]
            where.setdefault(mid, set()).add(analysis.paper_question_id)
    order = list(numbers)
    return [
        PaperWeakness(
            misconception_id=mid,
            label=labels[mid],
            occurrences=n,
            question_numbers=[numbers[q] for q in order if q in where[mid]],
        )
        for mid, n in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]


def _suggestions(db: Session, topic_id: str | None, focus: str | None) -> list[str]:
    if topic_id is None:
        return []
    questions = db.scalars(
        select(QuestionRow).where(QuestionRow.topic_id == topic_id).order_by(QuestionRow.position)
    ).all()

    def exercises(q: QuestionRow) -> bool:
        mistakes = (q.reference or {}).get("known_mistakes") or []
        return focus is not None and any(m.get("misconception_id") == focus for m in mistakes)

    return [q.id for q in sorted(questions, key=lambda q: not exercises(q))][:5]


def review(db: Session, assignment_id: str, teacher_id: str) -> PaperAssignmentReview:
    row = _owned(db, assignment_id, teacher_id=teacher_id)
    paper = db.get(PaperRow, row.paper_id)
    segment = _segment(db, row)
    numbers = {q.id: q.number for q in segment}
    session = db.get(PaperSessionRow, row.session_id) if row.session_id else None
    if session is not None:
        service._expire(db, session)
    marking = None
    if session is not None and session.status == "submitted":
        latest = db.scalars(
            select(PaperMarkingRow)
            .where(PaperMarkingRow.session_id == session.id)
            .order_by(PaperMarkingRow.created_at.desc(), PaperMarkingRow.id.desc())
        ).first()
        marking = (
            marking_service._contract(latest)
            if latest is not None
            else marking_service.mark_session(
                db, session.id, RequestPaperMarking(student_id=session.student_id)
            )
        )
    by_question = {m.paper_question_id: m for m in (marking.questions if marking else [])}
    questions = []
    for pq in segment:
        analysis = hints = None
        if session is not None:
            latest_analysis = db.scalars(
                select(PaperAnalysisRow)
                .where(
                    PaperAnalysisRow.session_id == session.id,
                    PaperAnalysisRow.paper_question_id == pq.id,
                )
                .order_by(PaperAnalysisRow.created_at.desc(), PaperAnalysisRow.id.desc())
            ).first()
            analysis = analysis_service._contract(latest_analysis) if latest_analysis else None
            hints = [
                hint_service._contract(h)
                for h in db.scalars(
                    select(PaperHintRow)
                    .where(
                        PaperHintRow.session_id == session.id,
                        PaperHintRow.paper_question_id == pq.id,
                    )
                    .order_by(PaperHintRow.created_at, PaperHintRow.id)
                ).all()
            ]
        answer = ((session.answers or {}).get(pq.id) or {}).get("text", "") if session else ""
        questions.append(
            AssignmentQuestionReview(
                paper_question_id=pq.id,
                question_number=pq.number,
                max_marks=pq.marks,
                question_id=pq.question_id,
                answer=answer,
                analysis=analysis,
                hints=hints or [],
                marking=by_question.get(pq.id),
            )
        )
    weaknesses = _weaknesses(db, session.id, numbers) if session is not None else []
    lost = [
        m.question_number
        for m in (marking.questions if marking else [])
        if m.status == "needs_review"
        or (m.status in ("marked", "blank") and (m.awarded or 0) < m.max_marks)
    ]
    topic_id = (paper.topic_ids or [None])[0] if paper else None
    focus = weaknesses[0].misconception_id if weaknesses else None
    return PaperAssignmentReview(
        assignment=_contract(db, row),
        questions=questions,
        weaknesses=weaknesses,
        lost_marks_question_numbers=lost,
        topic_id=topic_id,
        suggested_question_ids=_suggestions(db, topic_id, focus),
        remediation_assignment_ids=list(row.remediation_ids or []),
    )


def create_remediation(
    db: Session, assignment_id: str, body: CreatePaperRemediationRequest
) -> RevisionAssignment:
    report = review(db, assignment_id, body.teacher_id)
    row = _owned(db, assignment_id, teacher_id=body.teacher_id)
    if report.assignment.status != "submitted":
        raise _conflict("Set revision once the student has submitted the paper.", "not_submitted")
    if report.topic_id is None:
        raise _conflict(
            "This paper isn't linked to a topic, so there is no practice to set.", "no_topic"
        )
    focus = body.focus_misconception_id or (
        report.weaknesses[0].misconception_id if report.weaknesses else None
    )
    question_ids = list(body.question_ids) or (
        _suggestions(db, report.topic_id, focus)
        if body.focus_misconception_id
        else report.suggested_question_ids
    )
    if not question_ids:
        raise _conflict("There are no practice questions for this topic yet.", "no_questions")
    paper_name = f"{report.assignment.paper_title} ({report.assignment.paper_series})"
    created = progress_service.create_assignments(
        db,
        CreateRevisionAssignmentRequest(
            teacher_id=row.teacher_id,
            class_id=row.class_id,
            student_ids=[row.student_id],
            topic_id=report.topic_id,
            target=AssignmentTarget(type="practice", question_ids=question_ids),
            focus_misconception_id=focus,
            note=body.note or f"Revision after {paper_name}.",
        ),
    ).assignments[0]
    row.remediation_ids = [*(row.remediation_ids or []), created.assignment_id]
    db.commit()
    logger.info("paper.remediation assignment=%s revision=%s", row.id, created.assignment_id)
    return created

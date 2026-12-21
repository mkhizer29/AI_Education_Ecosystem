"""Licensing gate for past papers (S08 rule, enforced by E01).

A paper reaches students only when it is `published`, and it can only become `published` when
its source passes this check. Board past papers are copyrighted: without a named license and a
recorded permission they stay drafts, whoever uploads them.
"""

from app.contracts.papers import PaperSource
from app.core.errors import AppError


def publication_problems(source: PaperSource) -> list[str]:
    """Reasons this source may not be published. Empty when it may."""
    problems: list[str] = []
    if not source.attribution.strip():
        problems.append("Name who wrote or owns the paper (attribution).")
    if source.kind != "original":
        if not (source.license or "").strip():
            problems.append(f"A {source.kind} paper needs the license it is used under.")
        if not (source.permission_reference or "").strip():
            problems.append(
                f"A {source.kind} paper needs a record of the permission to use it "
                "(permission_reference)."
            )
    return problems


def require_publishable(paper_id: str, source: PaperSource) -> None:
    problems = publication_problems(source)
    if problems:
        raise AppError(
            403,
            "forbidden",
            "This paper can't be published until its permission to use it is recorded.",
            {"paper_id": paper_id, "reason": "paper_not_permitted", "problems": problems},
        )


def not_permitted(paper_id: str, status: str) -> AppError:
    """A student (or another teacher) asked for a paper that is not published."""
    return AppError(
        403,
        "forbidden",
        "This paper isn't available to students. It has not been published with permission.",
        {"paper_id": paper_id, "reason": "paper_not_permitted", "status": status},
    )

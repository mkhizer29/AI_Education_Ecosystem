"""Shared API contracts (Pydantic models) — the single source of truth.

These models define every request and response body exchanged between the student
instructor, the teacher virtual TA and the learning-intelligence services. The frontend's
TypeScript types are *generated* from them (see docs/api-contracts.md, "Changing a contract").

Rules:
* JSON field names are snake_case on the wire, in Python and in TypeScript.
* IDs are prefixed strings (see `common.py`), never bare integers.
* Models forbid unknown fields, so typos fail loudly in tests.
"""

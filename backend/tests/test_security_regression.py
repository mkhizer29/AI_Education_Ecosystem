"""S07 — security regression: access checks, hostile input, leaks and limits.

There is no login yet (S01). These tests pin down what is enforced today, and list what is not, so a
change in either direction is noticed.
"""

import itertools
import json
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.logging import MAX_BODY_BYTES
from app.db.models import ClassRow, LibraryDocumentRow, RecordingRow, UserRow
from app.main import create_app
from tests.conftest import make_settings

TEACHER, OTHER = "tch_demo_khan", "tch_other"
ALI, SARA = "stu_demo_ali", "stu_demo_sara"
TOPIC = "topic_simultaneous_linear_equations"
REC = "/api/v1/teacher/recordings/rec_mine"
LIB = "/api/v1/teacher/library"


@pytest.fixture
def mine(client: TestClient) -> TestClient:
    """A recording and a document of the demo teacher, and a second teacher with a class."""
    with client.app.state.session_factory() as db:
        db.add(UserRow(id=OTHER, role="teacher", display_name="Other"))
        db.flush()
        db.add(ClassRow(id="cls_other", teacher_id=OTHER, name="Other class"))
        db.add(
            RecordingRow(
                id="rec_mine", teacher_id=TEACHER, class_id="cls_demo_grade10", title="Mine",
                original_filename="a.mp3", content_type="audio/mpeg", size_bytes=1,
                storage_path="recordings/rec_mine.mp3", status="ready",
            )
        )  # fmt: skip
        db.add(
            LibraryDocumentRow(
                id="doc_mine", teacher_id=TEACHER, category="notes", category_source="auto",
                title="Mine", original_filename="a.txt", format="txt", content_type="text/plain",
                size_bytes=1, storage_path="documents/doc_mine.txt", status="ready",
            )
        )  # fmt: skip
        db.commit()
    return client


# --- Access ------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("GET", f"{LIB}/documents/doc_mine", None),
        ("GET", f"{LIB}/documents/doc_mine/passages", None),
        ("POST", f"{LIB}/documents/doc_mine/process", None),
        ("GET", f"{LIB}/items/doc_mine/file", None),
        ("GET", f"{LIB}/items/rec_mine/file", None),
        ("PATCH", f"{LIB}/documents/doc_mine", {"title": "Stolen"}),
        ("POST", f"{LIB}/questions", {"question": "x", "item_ids": ["rec_mine"]}),
        ("GET", f"{REC}/plan", None),
        ("PUT", f"{REC}/plan", {"objectives": [{"text": "x"}]}),
        ("GET", f"{REC}/coverage", None),
        ("POST", f"{REC}/coverage/generate", None),
        ("POST", f"{REC}/questions", {"question": "x"}),
    ],
)
def test_another_teacher_is_told_it_does_not_exist(mine, method, path, body) -> None:
    kwargs = {"json": {"teacher_id": OTHER, **body}} if body else {"params": {"teacher_id": OTHER}}
    response = mine.request(method, path, **kwargs)
    assert response.status_code == 404, response.text
    missing = mine.request(
        method,
        path.replace("_mine", "_none"),
        **json.loads(json.dumps(kwargs).replace("_mine", "_none")),
    )
    # Same wording as for something that isn't there: existence isn't revealed.
    same = response.json()["error"]["message"].replace("_mine", "_none")
    assert missing.json()["error"]["message"] == same


def test_a_student_cannot_use_anothers_session_or_assignment(client: TestClient) -> None:
    session = client.post(
        "/api/v1/instructor/sessions", json={"student_id": ALI, "context": {"topic_id": TOPIC}}
    ).json()["session_id"]
    message = {"student_id": SARA, "text": "hi", "input_mode": "text"}
    url = f"/api/v1/instructor/sessions/{session}"
    assert client.post(f"{url}/messages", json=message).status_code == 404
    patched = client.patch(f"{url}/tutor", json={"student_id": SARA, "pace": "slower"})
    assert patched.status_code == 404
    created = client.post(
        "/api/v1/assignments",
        json={
            "teacher_id": TEACHER,
            "class_id": "cls_demo_grade10",
            "student_ids": [ALI],
            "topic_id": TOPIC,
            "target": {"type": "practice", "question_ids": ["q_sle_001"]},
        },
    ).json()["assignments"][0]["assignment_id"]
    attempt = {"question_id": "q_sle_001", "mode": "guided", "assignment_id": created}
    url = "/api/v1/practice/attempts"
    assert client.post(url, json={**attempt, "student_id": SARA}).status_code == 400
    assert client.post(url, json={**attempt, "student_id": ALI}).status_code == 201


def test_a_teacher_cannot_write_into_anothers_class(mine: TestClient) -> None:
    upload = {"teacher_id": OTHER, "class_id": "cls_demo_grade10", "title": "x"}
    for url, file in (
        ("/api/v1/teacher/recordings", ("a.mp3", b"ID3" + b"\0" * 50, "audio/mpeg")),
        (f"{LIB}/documents", ("a.txt", b"hello there", "text/plain")),
    ):
        assert mine.post(url, data=upload, files={"file": file}).status_code == 422
    body = {
        "teacher_id": OTHER,
        "class_id": "cls_demo_grade10",
        "student_ids": [ALI],
        "topic_id": TOPIC,
        "target": {"type": "practice", "question_ids": ["q_sle_001"]},
    }
    assert mine.post("/api/v1/assignments", json=body).status_code == 400
    url = f"/api/v1/teacher/classes/cls_demo_grade10/topics/{TOPIC}/learning-signals"
    assert mine.get(url, params={"teacher_id": OTHER}).status_code == 400


# Reads that need no owner today. They must be protected when login arrives (S01). Adding a route
# that is neither protected nor listed here fails the test below.
KNOWN_OPEN_UNTIL_LOGIN = {
    "/api/v1/teacher/recordings",
    "/api/v1/teacher/recordings/{recording_id}",
    "/api/v1/teacher/recordings/{recording_id}/process",
    "/api/v1/teacher/recordings/{recording_id}/transcript",
    "/api/v1/teacher/recordings/{recording_id}/transcript/views/{mode}",
    "/api/v1/teacher/recordings/{recording_id}/summary",
    "/api/v1/teacher/recordings/{recording_id}/feedback",
    "/api/v1/teacher/recordings/{recording_id}/feedback/generate",
    "/api/v1/teacher/classes/{class_id}/topics/{topic_id}/learning-signals",
}


def test_every_teacher_route_needs_an_owner_or_is_a_known_gap(client: TestClient) -> None:
    schema = client.app.openapi()
    unprotected = set()
    for path, operations in schema["paths"].items():
        if not path.startswith("/api/v1/teacher/"):
            continue
        for operation in operations.values():
            query = {p["name"] for p in operation.get("parameters", []) if p.get("required")}
            content = operation.get("requestBody", {}).get("content", {})
            refs = [c["schema"].get("$ref", "").rsplit("/", 1)[-1] for c in content.values()]
            required = {
                name
                for ref in refs
                for name in schema["components"]["schemas"].get(ref, {}).get("required", [])
            }
            if "teacher_id" not in query | required:
                unprotected.add(path)
    assert unprotected == KNOWN_OPEN_UNTIL_LOGIN


# --- Hostile input -----------------------------------------------------------------------------

BAD_IDS = [
    "x",
    "' OR 1=1 --",
    "../../etc/passwd",
    "%00",
    "rec_" + "a" * 500,
    "<script>alert(1)</script>",
    "rec_ünïcode",
]
BAD_BODIES = [
    b"",
    b"{",
    b"[]",
    b"null",
    b'"text"',
    b'{"teacher_id": 5, "student_id": [], "question": {}}',
    b'{"__proto__": {"admin": true}}',
    b"\xff\xfe\x00",
    b'{"text": "' + b"a" * 100_000 + b'"}',
    b"[" * 500 + b"]" * 500,
]


def operations(client: TestClient):
    for path, methods in client.app.openapi()["paths"].items():
        for method in methods:
            yield method.upper(), path


def test_no_endpoint_fails_on_hostile_ids(client: TestClient) -> None:
    for (method, path), bad in itertools.product(list(operations(client)), BAD_IDS):
        url = re.sub(r"\{[^}]+\}", lambda _, value=bad: value, path)
        params = {"teacher_id": bad, "q": bad, "class_id": bad, "topic_id": bad, "limit": bad}
        response = client.request(method, url, params=params if method == "GET" else None)
        assert response.status_code < 500, f"{method} {path} with {bad!r}: {response.text[:200]}"


def test_no_endpoint_fails_on_hostile_bodies(client: TestClient) -> None:
    headers = {"content-type": "application/json"}
    for method, path in operations(client):
        if method not in ("POST", "PUT", "PATCH"):
            continue
        url = re.sub(r"\{([a-z]+)_id\}", lambda m: f"{m.group(1)[:3]}_x", path)
        for body in BAD_BODIES:
            response = client.request(method, url, content=body, headers=headers)
            # 501/503 = not configured: an answer, not a crash.
            assert response.status_code not in (500, 502, 504), (
                f"{method} {path} with {body[:40]!r}: {response.text[:200]}"
            )


def test_text_is_stored_as_text(client: TestClient) -> None:
    title = "<img src=x onerror=alert(1)> '; DROP TABLE recordings; --"
    created = client.post(
        f"{LIB}/documents",
        data={"teacher_id": TEACHER, "title": title},
        files={"file": ("a.txt", b"hello there everyone", "text/plain")},
    ).json()
    assert created["title"] == title
    listed = client.get(f"{LIB}/items", params={"teacher_id": TEACHER, "q": "DROP TABLE"}).json()
    assert [i["title"] for i in listed["items"]] == [title]
    assert client.get("/api/v1/teacher/recordings").status_code == 200


def test_huge_json_bodies_are_refused_unread(client: TestClient) -> None:
    response = client.post(
        "/api/v1/instructor/sessions",
        content=b"{}",
        headers={"content-type": "application/json", "content-length": str(MAX_BODY_BYTES + 1)},
    )
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "bad_request"
    ok = client.post(
        "/api/v1/instructor/sessions", content=b"{}", headers={"content-length": "not-a-number"}
    )
    assert ok.status_code in (400, 422)


# --- Leaks -------------------------------------------------------------------------------------


def test_security_headers_on_every_answer(client: TestClient) -> None:
    for response in (
        client.get("/api/v1/health"),
        client.get("/nope"),
        client.post(f"{LIB}/questions"),
    ):
        assert response.headers["x-content-type-options"] == "nosniff"
        assert response.headers["x-frame-options"] == "DENY"
        assert response.headers["referrer-policy"] == "no-referrer"


def test_only_listed_origins_may_read_answers(client: TestClient) -> None:
    allowed = client.get("/api/v1/health", headers={"Origin": "http://localhost:3000"})
    assert allowed.headers["access-control-allow-origin"] == "http://localhost:3000"
    for origin in ("https://evil.example", "http://localhost:3000.evil.example", "null"):
        response = client.get("/api/v1/health", headers={"Origin": origin})
        assert "access-control-allow-origin" not in response.headers


def test_keys_and_paths_never_appear_in_answers_or_logs(tmp_path: Path, caplog) -> None:
    secrets = {
        "llm_api_key": "gsk_llm_secret",
        "stt_api_key": "gsk_stt_secret",
        "ops_token": "ops_secret",
    }
    settings = make_settings(tmp_path, llm_provider="groq", stt_provider="groq", **secrets)
    with caplog.at_level("DEBUG", logger="app"), TestClient(create_app(settings)) as client:
        texts = [
            client.get(url).text
            for url in (
                "/api/v1/health",
                "/api/v1/ops/status",
                "/openapi.json",
                "/api/v1/nope",
                "/api/v1/teacher/recordings",
            )
        ]
    for text in [*texts, caplog.text]:
        for secret in secrets.values():
            assert secret not in text
    assert not any(str(tmp_path) in text for text in texts)


def test_storage_paths_are_never_sent(mine: TestClient) -> None:
    for url in (
        REC,
        f"{LIB}/items?teacher_id={TEACHER}",
        f"{LIB}/documents/doc_mine?teacher_id={TEACHER}",
    ):
        text = mine.get(url).text
        assert "storage_path" not in text and "documents/doc_mine" not in text


def test_student_questions_never_contain_the_answer(client: TestClient) -> None:
    for path in (
        "/api/v1/curriculum/questions/q_sle_001",
        f"/api/v1/curriculum/topics/{TOPIC}/questions",
    ):
        text = client.get(path).text
        for private in ("final_answer", "reference", "known_mistakes"):
            assert f'"{private}"' not in text


def test_the_tutor_never_sends_its_answer_key(client: TestClient) -> None:
    session = client.post(
        "/api/v1/instructor/sessions", json={"student_id": ALI, "context": {"topic_id": TOPIC}}
    ).json()
    url = f"/api/v1/instructor/sessions/{session['session_id']}"
    message = {"student_id": ALI, "text": "ok", "input_mode": "text"}
    texts = [client.post(f"{url}/messages", json=message).text, client.get(url).text]
    texts.append(client.get(f"{url}/tutor").text)
    for text in texts:
        for private in ('"key"', '"forbidden"', '"worked"', '"hints"'):
            assert private not in text


def test_developer_routes_do_not_exist_in_production(tmp_path: Path) -> None:
    settings: Settings = make_settings(tmp_path, app_env="production")
    with TestClient(create_app(settings)) as client:
        assert client.get("/api/v1/dev/identities").status_code == 404
        assert not any("/dev/" in path for path in client.app.openapi()["paths"])

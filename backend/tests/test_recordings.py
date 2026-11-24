"""P07 — lesson recording upload, listing and retrieval (real SQLite + local file storage).

Every test runs against a temporary database and upload directory (see conftest.make_settings);
nothing is written to backend/data/.
"""

import io
import sqlite3
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.db.models import ClassRow, RecordingRow, UserRow
from app.domains.teacher import recording_service as service
from app.main import create_app
from tests.conftest import make_settings

URL = "/api/v1/teacher/recordings"
TEACHER = "tch_demo_khan"
CLASS = "cls_demo_grade10"
TOPIC = "topic_simultaneous_linear_equations"

# Minimal byte sequences that pass the signature check for each supported format.
MP3 = b"ID3\x04\x00\x00\x00\x00\x00\x00" + b"\xff\xfb\x90\x00" + b"\x00" * 400
WAV = b"RIFF" + (436).to_bytes(4, "little") + b"WAVEfmt " + b"\x00" * 420
M4A = b"\x00\x00\x00\x20ftypM4A \x00\x00\x00\x00" + b"\x00" * 400
MP4 = b"\x00\x00\x00\x18ftypisom\x00\x00\x02\x00" + b"\x00" * 400
WEBM = b"\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01\x42\x82\x84webm" + b"\x00" * 400


def form(**overrides) -> dict:
    values = {"teacher_id": TEACHER, "class_id": CLASS, "title": "Week 6 · Elimination"}
    values.update(overrides)
    return {k: v for k, v in values.items() if v is not None}


def upload(client: TestClient, filename="lesson.mp3", content=MP3, content_type="audio/mpeg", **f):
    return client.post(URL, data=form(**f), files={"file": (filename, content, content_type)})


def uploads_dir(settings: Settings) -> Path:
    return settings.resolved_file_storage_dir


def stored_files(settings: Settings) -> list[Path]:
    root = uploads_dir(settings)
    return sorted(p for p in root.rglob("*") if p.is_file()) if root.exists() else []


def db_rows(settings: Settings) -> list[tuple]:
    """Read the recordings table through a fresh sqlite3 connection (not the app's engine)."""
    path = settings.resolved_database_url.removeprefix("sqlite:///")
    with sqlite3.connect(path) as conn:
        return conn.execute(
            "SELECT id, teacher_id, class_id, topic_id, title, original_filename, content_type, "
            "size_bytes, storage_path, status FROM recordings ORDER BY created_at"
        ).fetchall()


def assert_file_error(response, status: int, error_type: str) -> None:
    assert response.status_code == status, response.text
    error = response.json()["error"]
    assert error["code"] == ("validation_error" if status == 422 else "bad_request")
    [detail] = error["details"]["errors"]
    assert detail["loc"] == ["body", "file"]
    assert detail["type"] == error_type


def assert_nothing_stored(settings: Settings) -> None:
    assert stored_files(settings) == []
    assert db_rows(settings) == []


# --- Successful uploads ---------------------------------------------------------------------


def test_mp3_upload_returns_201_with_contract(client: TestClient, settings: Settings) -> None:
    response = upload(client, topic_id=TOPIC)
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["recording_id"].startswith("rec_")
    assert body["teacher_id"] == TEACHER
    assert body["class_id"] == CLASS
    assert body["topic_id"] == TOPIC
    assert body["title"] == "Week 6 · Elimination"
    assert body["original_filename"] == "lesson.mp3"
    assert body["content_type"] == "audio/mpeg"
    assert body["size_bytes"] == len(MP3)
    assert body["duration_ms"] is None
    assert body["status"] == "uploaded"
    assert body["error"] is None
    assert body["created_at"].endswith("Z") or body["created_at"].endswith("+00:00")
    # Internal storage details never leak to clients.
    assert "storage_path" not in body
    assert str(uploads_dir(settings)) not in response.text


@pytest.mark.parametrize(
    ("filename", "content", "content_type"),
    [
        ("lesson.mp4", MP4, "video/mp4"),
        ("lesson.webm", WEBM, "video/webm"),
        ("lesson.wav", WAV, "audio/wav"),
        ("lesson.m4a", M4A, "audio/x-m4a"),
        ("voice-memo.webm", WEBM, "audio/webm"),
    ],
)
def test_supported_formats_upload(client: TestClient, filename, content, content_type) -> None:
    response = upload(client, filename=filename, content=content, content_type=content_type)
    assert response.status_code == 201, response.text
    assert response.json()["content_type"] == content_type
    assert response.json()["size_bytes"] == len(content)


def test_generic_content_type_falls_back_to_canonical(client: TestClient) -> None:
    response = upload(
        client, filename="lesson.m4a", content=M4A, content_type="application/octet-stream"
    )
    assert response.status_code == 201, response.text
    assert response.json()["content_type"] == "audio/mp4"


def test_topic_is_optional(client: TestClient) -> None:
    response = upload(client)
    assert response.status_code == 201, response.text
    assert response.json()["topic_id"] is None


def test_metadata_persisted_in_sqlite(client: TestClient, settings: Settings) -> None:
    rec = upload(client, topic_id=TOPIC).json()
    [row] = db_rows(settings)
    rec_id, teacher, klass, topic, title, original, ctype, size, storage_path, status = row
    assert (rec_id, teacher, klass, topic) == (rec["recording_id"], TEACHER, CLASS, TOPIC)
    assert (title, original, ctype, size, status) == (
        "Week 6 · Elimination",
        "lesson.mp3",
        "audio/mpeg",
        len(MP3),
        "uploaded",
    )
    # Relative, server-generated, POSIX-style path.
    assert storage_path == f"recordings/{rec['recording_id']}.mp3"
    assert not Path(storage_path).is_absolute()


def test_stored_file_exists_with_exact_bytes(client: TestClient, settings: Settings) -> None:
    rec = upload(client).json()
    expected = uploads_dir(settings) / "recordings" / f"{rec['recording_id']}.mp3"
    assert stored_files(settings) == [expected]
    assert expected.read_bytes() == MP3


def test_stored_file_is_reachable_for_transcription(client: TestClient, settings: Settings) -> None:
    """P08 opens the file through the service helper using only the DB row."""
    rec = upload(client).json()
    with client.app.state.session_factory() as db:
        row = service.get_recording_row(db, rec["recording_id"])
        path = service.recording_file_path(settings, row)
    assert path.is_file()
    assert path.read_bytes() == MP3


def test_recording_file_path_rejects_escaping_paths(settings: Settings) -> None:
    row = RecordingRow(storage_path="../../outside.mp3")
    with pytest.raises(service.AppError):
        service.recording_file_path(settings, row)


# --- Retrieval and listing ------------------------------------------------------------------


def test_get_recording_by_id(client: TestClient) -> None:
    rec = upload(client).json()
    response = client.get(f"{URL}/{rec['recording_id']}")
    assert response.status_code == 200
    assert response.json() == rec


def test_unknown_recording_returns_404(client: TestClient) -> None:
    response = client.get(f"{URL}/rec_0000000000000000")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"


def test_malformed_recording_id_returns_422(client: TestClient) -> None:
    response = client.get(f"{URL}/not-a-recording")
    assert response.status_code == 422


def test_list_is_empty_initially(client: TestClient) -> None:
    response = client.get(URL)
    assert response.status_code == 200
    assert response.json() == {"recordings": []}


def add_other_teacher(client: TestClient) -> None:
    with client.app.state.session_factory() as db:
        db.add(UserRow(id="tch_test_other", role="teacher", display_name="Other Teacher"))
        db.flush()  # no ORM relationships, so insert the teacher before its class
        db.add(ClassRow(id="cls_test_other", teacher_id="tch_test_other", name="Other class"))
        db.commit()


def test_list_newest_first_and_filters(client: TestClient) -> None:
    add_other_teacher(client)
    first = upload(client, title="First").json()
    second = upload(client, title="Second").json()
    other = upload(client, title="Other", teacher_id="tch_test_other", class_id="cls_test_other")
    assert other.status_code == 201, other.text

    all_ids = [r["recording_id"] for r in client.get(URL).json()["recordings"]]
    assert all_ids == [other.json()["recording_id"], second["recording_id"], first["recording_id"]]

    mine = client.get(URL, params={"teacher_id": TEACHER}).json()["recordings"]
    assert [r["title"] for r in mine] == ["Second", "First"]

    by_class = client.get(URL, params={"class_id": "cls_test_other"}).json()["recordings"]
    assert [r["title"] for r in by_class] == ["Other"]

    both = client.get(URL, params={"teacher_id": TEACHER, "class_id": "cls_test_other"})
    assert both.json() == {"recordings": []}

    nobody = client.get(URL, params={"teacher_id": "tch_nobody"})
    assert nobody.json() == {"recordings": []}


# --- Reference validation -------------------------------------------------------------------


def assert_reference_error(response, field: str) -> None:
    assert response.status_code == 422, response.text
    error = response.json()["error"]
    assert error["code"] == "validation_error"
    assert error["details"]["errors"][0]["loc"] == ["body", field]


def test_class_of_another_teacher_is_rejected(client: TestClient, settings: Settings) -> None:
    add_other_teacher(client)
    response = upload(client, class_id="cls_test_other")
    assert_reference_error(response, "class_id")
    assert "does not belong" in response.json()["error"]["message"]
    assert_nothing_stored(settings)


def test_unknown_teacher_is_rejected(client: TestClient, settings: Settings) -> None:
    assert_reference_error(upload(client, teacher_id="tch_nobody"), "teacher_id")
    assert_nothing_stored(settings)


def test_unknown_class_is_rejected(client: TestClient, settings: Settings) -> None:
    assert_reference_error(upload(client, class_id="cls_nobody"), "class_id")
    assert_nothing_stored(settings)


def test_unknown_topic_is_rejected(client: TestClient, settings: Settings) -> None:
    assert_reference_error(upload(client, topic_id="topic_does_not_exist"), "topic_id")
    assert_nothing_stored(settings)


def test_blank_title_is_rejected(client: TestClient, settings: Settings) -> None:
    assert_reference_error(upload(client, title="   "), "title")
    assert_nothing_stored(settings)


def test_missing_fields_fail_request_validation(client: TestClient, settings: Settings) -> None:
    response = client.post(URL, data={"teacher_id": TEACHER}, files={"file": ("a.mp3", MP3)})
    assert response.status_code == 422
    locs = [e["loc"] for e in response.json()["error"]["details"]["errors"]]
    assert ["body", "class_id"] in locs and ["body", "title"] in locs
    assert_nothing_stored(settings)


# --- File validation ------------------------------------------------------------------------


def test_empty_file_is_rejected(client: TestClient, settings: Settings) -> None:
    assert_file_error(upload(client, content=b""), 422, "empty_file")
    assert_nothing_stored(settings)


@pytest.mark.parametrize(
    ("filename", "content_type"),
    [
        ("notes.txt", "text/plain"),
        ("photo.png", "image/png"),
        ("lesson.mov", "video/quicktime"),
        ("lesson", "audio/mpeg"),
        ("script.mp3.exe", "application/octet-stream"),
    ],
)
def test_unsupported_extension_is_rejected(client, settings, filename, content_type) -> None:
    assert_file_error(
        upload(client, filename=filename, content_type=content_type), 422, "unsupported_file_type"
    )
    assert_nothing_stored(settings)


def test_mismatched_content_type_is_rejected(client: TestClient, settings: Settings) -> None:
    assert_file_error(upload(client, content_type="image/png"), 422, "content_type_mismatch")
    assert_nothing_stored(settings)


@pytest.mark.parametrize(
    ("filename", "content", "content_type"),
    [
        ("renamed.mp3", b"This is just a text file pretending to be audio.", "audio/mpeg"),
        ("renamed.wav", MP3, "audio/wav"),
        ("renamed.mp4", WEBM, "video/mp4"),
        ("renamed.webm", MP4, "video/webm"),
        ("renamed.m4a", b"MZ\x90\x00" + b"\x00" * 100, "audio/mp4"),
    ],
)
def test_wrong_file_signature_is_rejected(
    client, settings, filename, content, content_type
) -> None:
    assert_file_error(
        upload(client, filename=filename, content=content, content_type=content_type),
        422,
        "invalid_signature",
    )
    assert_nothing_stored(settings)


@pytest.fixture
def small_limit_client(tmp_path: Path):
    settings = make_settings(tmp_path, max_upload_mb=1)
    with TestClient(create_app(settings)) as client:
        yield client, settings


def test_oversized_file_is_rejected(small_limit_client) -> None:
    client, settings = small_limit_client
    content = MP3 + b"\x00" * (1024 * 1024)  # just over 1 MB
    assert_file_error(upload(client, content=content), 413, "file_too_large")
    assert_nothing_stored(settings)


def test_file_at_the_limit_is_accepted(small_limit_client) -> None:
    client, settings = small_limit_client
    content = MP3 + b"\x00" * (1024 * 1024 - len(MP3))  # exactly 1 MB
    response = upload(client, content=content)
    assert response.status_code == 201, response.text
    assert response.json()["size_bytes"] == 1024 * 1024


def test_request_far_over_limit_is_rejected_before_parsing(small_limit_client) -> None:
    client, settings = small_limit_client
    content = MP3 + b"\x00" * (3 * 1024 * 1024)
    response = upload(client, content=content)
    assert_file_error(response, 413, "file_too_large")
    assert_nothing_stored(settings)


def test_streaming_copy_enforces_limit_and_cleans_up(tmp_path: Path) -> None:
    destination = tmp_path / "rec_test.mp3"
    with pytest.raises(service.AppError) as excinfo:
        service._stream_to_disk(
            io.BytesIO(b"x" * (3 * service.CHUNK_SIZE)), destination, 2 * service.CHUNK_SIZE, 2
        )
    assert excinfo.value.status_code == 413
    assert not destination.exists()


# --- Filenames and storage safety -----------------------------------------------------------


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("../../evil.mp3", "evil.mp3"),
        ("..\\..\\windows\\evil.mp3", "evil.mp3"),
        ("/etc/passwd.mp3", "passwd.mp3"),
        ("C:\\Users\\teacher\\lesson.mp3", "lesson.mp3"),
        ('bad<>:"|?*name.mp3', "bad_______name.mp3"),
        ("tab\tnew\nline.mp3", "tab_new_line.mp3"),
        ("..", "recording"),
        ("", "recording"),
        (None, "recording"),
    ],
)
def test_sanitize_filename(raw, expected) -> None:
    assert service.sanitize_filename(raw) == expected


def test_sanitize_filename_truncates_but_keeps_extension() -> None:
    name = service.sanitize_filename("a" * 400 + ".mp3")
    assert len(name) == 300
    assert name.endswith(".mp3")


@pytest.mark.parametrize(
    "filename", ["../../evil.mp3", "..\\..\\evil.mp3", "/tmp/evil.mp3", "uploads/../../evil.mp3"]
)
def test_malicious_filenames_stay_inside_storage(client, settings, tmp_path, filename) -> None:
    response = upload(client, filename=filename)
    assert response.status_code == 201, response.text
    rec = response.json()
    assert rec["original_filename"] == "evil.mp3"
    [stored] = stored_files(settings)
    assert stored.name == f"{rec['recording_id']}.mp3"
    assert stored.resolve().is_relative_to(uploads_dir(settings).resolve())
    assert not (tmp_path / "evil.mp3").exists()
    assert not (uploads_dir(settings).parent / "evil.mp3").exists()


def test_same_filename_twice_never_overwrites(client: TestClient, settings: Settings) -> None:
    a = upload(client, content=MP3 + b"A").json()
    b = upload(client, content=MP3 + b"B").json()
    assert a["recording_id"] != b["recording_id"]
    files = stored_files(settings)
    assert len(files) == 2
    assert {f.read_bytes()[-1:] for f in files} == {b"A", b"B"}


def test_existing_file_is_never_overwritten(tmp_path: Path) -> None:
    destination = tmp_path / "rec_taken.mp3"
    destination.write_bytes(b"original")
    with pytest.raises(FileExistsError):
        service._stream_to_disk(io.BytesIO(MP3), destination, 10_000, 1)
    assert destination.read_bytes() == b"original"


# --- Failure cleanup ------------------------------------------------------------------------


def create_with(db, settings: Settings, source) -> None:
    service.create_recording(
        db,
        settings,
        source=source,
        filename="lesson.mp3",
        content_type="audio/mpeg",
        declared_size=None,
        teacher_id=TEACHER,
        class_id=CLASS,
        title="Lesson",
        topic_id=None,
    )


def test_database_failure_removes_stored_file(client, settings, monkeypatch) -> None:
    with client.app.state.session_factory() as db:

        def failing_commit() -> None:
            raise RuntimeError("disk I/O error")

        monkeypatch.setattr(db, "commit", failing_commit)
        with pytest.raises(RuntimeError):
            create_with(db, settings, io.BytesIO(MP3))
    assert_nothing_stored(settings)


class FailingUpload(io.BytesIO):
    """Serves the signature head and the first chunk, then fails like a dropped connection."""

    def __init__(self, data: bytes) -> None:
        super().__init__(data)
        self.reads = 0

    def read(self, size: int | None = -1) -> bytes:
        self.reads += 1
        if self.reads >= 3:  # 1: signature head, 2: first chunk (written to disk), 3: fail
            raise OSError("connection reset while reading upload")
        return super().read(size)


def test_failure_during_copy_leaves_no_partial_file(client, settings) -> None:
    with client.app.state.session_factory() as db:
        with pytest.raises(OSError):
            create_with(db, settings, FailingUpload(MP3))
    assert_nothing_stored(settings)


# --- Persistence across restarts ------------------------------------------------------------


def test_recording_survives_app_restart(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    with TestClient(create_app(settings)) as first:
        rec = upload(first, topic_id=TOPIC).json()

    # A brand-new app (new engine, new connections, startup seeding runs again).
    with TestClient(create_app(make_settings(tmp_path))) as second:
        response = second.get(f"{URL}/{rec['recording_id']}")
        assert response.status_code == 200
        assert response.json() == rec
        assert second.get(URL).json() == {"recordings": [rec]}
    assert (
        settings.resolved_file_storage_dir / "recordings" / f"{rec['recording_id']}.mp3"
    ).is_file()


def test_upload_never_starts_processing(client: TestClient) -> None:
    rec = upload(client).json()
    url = f"{URL}/{rec['recording_id']}"
    # P10 feedback needs a processed recording; reading it never starts anything.
    feedback = client.get(f"{url}/feedback")
    assert feedback.status_code == 409
    assert feedback.json()["error"]["details"]["reason"] == "not_ready"
    # P08 needs AI keys; without them nothing starts and the status is untouched.
    process = client.post(f"{url}/process")
    assert process.status_code == 503
    assert process.json()["error"]["code"] == "ai_not_configured"
    assert client.get(url).json()["status"] == "uploaded"

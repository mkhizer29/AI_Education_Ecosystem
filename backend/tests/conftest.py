from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app


def make_settings(tmp_path: Path, **overrides) -> Settings:
    """Isolated settings: temp SQLite DB, temp uploads, never reads the developer's .env."""
    values = {
        "app_env": "test",
        "database_url": f"sqlite:///{(tmp_path / 'test.db').as_posix()}",
        "file_storage_dir": str(tmp_path / "uploads"),
        "seed_on_startup": True,
        "log_level": "WARNING",
    }
    values.update(overrides)
    return Settings(_env_file=None, **values)


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return make_settings(tmp_path)


@pytest.fixture
def client(settings: Settings) -> Iterator[TestClient]:
    with TestClient(create_app(settings)) as test_client:  # runs lifespan (create + seed)
        yield test_client

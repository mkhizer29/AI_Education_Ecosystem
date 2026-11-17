"""Write the OpenAPI schema to /contracts/openapi.json (input for frontend type generation).

python -m app.scripts.export_openapi
"""

import json
from pathlib import Path

from app.core.config import REPO_ROOT, Settings

OPENAPI_PATH = REPO_ROOT / "contracts" / "openapi.json"


def build_openapi() -> dict:
    from app.main import create_app

    # A fixed, file-free configuration so the schema never depends on a developer's .env.
    settings = Settings(
        _env_file=None,
        app_env="development",
        seed_on_startup=False,
        database_url="sqlite:///:memory:",
    )
    return create_app(settings).openapi()


def render(schema: dict) -> str:
    return json.dumps(schema, indent=2, ensure_ascii=False, sort_keys=True) + "\n"


def main(path: Path = OPENAPI_PATH) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(render(build_openapi()), encoding="utf-8", newline="\n")
    print(f"Wrote {path}")


if __name__ == "__main__":
    main()

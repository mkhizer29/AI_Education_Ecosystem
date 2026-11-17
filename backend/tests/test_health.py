from fastapi.testclient import TestClient

from app.contracts.common import HealthResponse
from app.main import create_app
from tests.conftest import make_settings


def test_health_ok_without_ai_credentials(client: TestClient) -> None:
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    body = HealthResponse.model_validate(response.json())
    assert body.status == "ok"
    assert body.database == "ok"
    assert body.ai.llm.configured is False
    assert body.ai.speech_to_text.configured is False


def test_health_reports_configured_provider(tmp_path) -> None:
    settings = make_settings(tmp_path, llm_provider="example", llm_api_key="not-a-real-key")
    with TestClient(create_app(settings)) as client:
        ai = client.get("/api/v1/health").json()["ai"]
    assert ai["llm"] == {"provider": "example", "configured": True}
    assert ai["text_to_speech"]["configured"] is False


def test_cors_allows_frontend_origin(client: TestClient) -> None:
    response = client.options(
        "/api/v1/health",
        headers={"Origin": "http://localhost:3000", "Access-Control-Request-Method": "GET"},
    )
    assert response.headers.get("access-control-allow-origin") == "http://localhost:3000"


def test_unknown_route_uses_error_envelope(client: TestClient) -> None:
    response = client.get("/api/v1/does-not-exist")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"

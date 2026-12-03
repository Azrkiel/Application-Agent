import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.main import app
from app.models import HealthResponse


def test_health_without_postgres() -> None:
    with TestClient(app) as client:
        response = client.get("/health")
        schema = client.get("/openapi.json").json()

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
    health_endpoint = schema["paths"]["/health"]["get"]
    assert health_endpoint["responses"]["200"]["content"]["application/json"]["schema"] == {
        "$ref": "#/components/schemas/HealthResponse",
    }
    health_schema = schema["components"]["schemas"]["HealthResponse"]
    assert health_schema["required"] == ["status"]
    assert health_schema["additionalProperties"] is False


@pytest.mark.parametrize(
    "payload",
    [{}, {"status": "down"}, {"status": 1}, {"status": "ok", "unexpected": True}],
)
def test_health_response_rejects_invalid_payloads(payload: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        HealthResponse.model_validate(payload)

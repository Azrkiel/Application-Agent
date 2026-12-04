import asyncio
import json

import httpx2
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.draft import DraftConfig, OPENAI_RESPONSES_URL, config_from_environment
from app.main import create_app

ORIGIN = "chrome-extension://" + "a" * 32
LOCAL_TOKEN = "local_token_for_tests_only_" + "x" * 24
PROVIDER_KEY = "mock-provider-key"
IDEMPOTENCY_KEY = "00000000-0000-4000-8000-000000000001"
HEADERS = {
    "Authorization": f"Bearer {LOCAL_TOKEN}",
    "Origin": ORIGIN,
    "Idempotency-Key": IDEMPOTENCY_KEY,
}
EVIDENCE = {
    "factId": "00000000-0000-4000-8000-000000000002",
    "factRevision": 1,
    "spanIds": ["00000000-0000-4000-8000-000000000003"],
    "quote": "B.S. Mathematics",
}
PACKET = {
    "schemaVersion": 1,
    "field": {"fieldId": "degree", "label": "Degree"},
    "evidence": [EVIDENCE],
}
OUTPUT = {
    "fieldId": "degree",
    "evidence": [EVIDENCE],
    "value": "B.S. Mathematics",
    "question": None,
}
OUTPUT_TEXT = json.dumps(OUTPUT)


def completed_response(output=OUTPUT_TEXT):
    return httpx2.Response(200, json={
        "status": "completed",
        "output": [
            {"type": "reasoning"},
            {"type": "message", "content": [{"type": "output_text", "text": output}]},
        ],
    })


def draft_app(handler, **settings):
    config = DraftConfig(
        token=SecretStr(LOCAL_TOKEN), provider="api-key",
        api_key=SecretStr(PROVIDER_KEY), origin=ORIGIN, **settings,
    )
    return create_app(config, transport=httpx2.MockTransport(handler))


def draft_client(app, *, base_url="http://127.0.0.1:8000", client=("127.0.0.1", 12345)):
    return TestClient(app, base_url=base_url, client=client)


def forbidden_provider_call(_request):
    pytest.fail("Rejected requests must never reach the provider")


def test_draft_posts_bounded_packet_and_deduplicates():
    requests = []

    def provider(request):
        requests.append(request)
        assert str(request.url) == OPENAI_RESPONSES_URL
        assert request.headers["Authorization"] == f"Bearer {PROVIDER_KEY}"
        assert ORIGIN not in str(request.headers)
        assert LOCAL_TOKEN not in str(request.headers)
        assert IDEMPOTENCY_KEY not in str(request.headers)
        payload = json.loads(request.content)
        assert PROVIDER_KEY not in request.content.decode()
        assert payload["store"] is False
        assert payload["model"] == "gpt-4.1-mini"
        assert payload["max_output_tokens"] == 1600
        assert "tools" not in payload
        assert json.loads(payload["input"]) == PACKET
        format = payload["text"]["format"]
        assert format["type"] == "json_schema"
        assert format["strict"] is True
        assert format["schema"]["additionalProperties"] is False
        assert set(format["schema"]["required"]) == {"fieldId", "evidence", "value", "question"}
        return completed_response()

    with draft_client(draft_app(provider)) as client:
        first = client.post("/v1/draft", headers=HEADERS, json=PACKET)
        replay = client.post("/v1/draft", headers=HEADERS, json=PACKET)
        conflict = client.post("/v1/draft", headers=HEADERS, json={**PACKET, "evidence": []})

    assert first.status_code == replay.status_code == 200
    assert first.json() == replay.json() == {"output": OUTPUT_TEXT}
    assert first.headers["access-control-allow-origin"] == ORIGIN
    assert first.headers["cache-control"] == "no-store"
    assert conflict.status_code == 409
    assert len(requests) == 1


def test_disabled_drafting_keeps_health_available():
    with draft_client(create_app()) as client:
        assert client.get("/health").status_code == 200
        assert client.post("/v1/draft", headers=HEADERS, json=PACKET).status_code == 503


def test_draft_accepts_manually_confirmed_evidence_without_document_spans():
    manual_evidence = {**EVIDENCE, "spanIds": []}
    packet = {**PACKET, "evidence": [manual_evidence]}
    output = {**OUTPUT, "evidence": [manual_evidence]}

    def provider(request):
        assert json.loads(json.loads(request.content)["input"]) == packet
        return completed_response(json.dumps(output))

    with draft_client(draft_app(provider)) as client:
        response = client.post("/v1/draft", headers=HEADERS, json=packet)

    assert response.status_code == 200
    assert json.loads(response.json()["output"]) == output


@pytest.mark.parametrize(("override", "status"), [
    ({"Authorization": "Bearer wrong"}, 401),
    ({"Origin": "null"}, 403),
    ({"Origin": "https://untrusted.example"}, 403),
    ({"Idempotency-Key": "invalid"}, 400),
    ({"Content-Type": "text/plain"}, 415),
])
def test_draft_rejects_invalid_request_headers(override, status):
    with draft_client(draft_app(forbidden_provider_call)) as client:
        response = client.post("/v1/draft", headers={**HEADERS, **override}, json=PACKET)
    assert response.status_code == status


@pytest.mark.parametrize(("base_url", "client_addr"), [
    ("http://untrusted.example", ("127.0.0.1", 12345)),
    ("http://127.0.0.1:8000", ("192.0.2.1", 12345)),
])
def test_draft_requires_loopback_host_and_peer(base_url, client_addr):
    with draft_client(
        draft_app(forbidden_provider_call), base_url=base_url, client=client_addr
    ) as client:
        response = client.post("/v1/draft", headers=HEADERS, json=PACKET)
    assert response.status_code == 403


def test_preflight_allows_only_configured_extension_origin():
    with draft_client(draft_app(forbidden_provider_call)) as client:
        preflight = {
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type,idempotency-key",
        }
        allowed = client.options("/v1/draft", headers={**preflight, "Origin": ORIGIN})
        denied = client.options(
            "/v1/draft", headers={**preflight, "Origin": "https://untrusted.example"}
        )
    assert allowed.status_code == 200
    assert allowed.headers["access-control-allow-origin"] == ORIGIN
    assert denied.status_code == 400
    assert "access-control-allow-origin" not in denied.headers


@pytest.mark.parametrize("changes", [
    {"profile": {"raw": "synthetic-private-profile"}},
    {"schemaVersion": 2},
    {"schemaVersion": True},
    {"field": {"fieldId": "degree", "label": "Degree", "rawProfile": "synthetic"}},
    {"evidence": [{**EVIDENCE, "quote": "x" * 513}]},
    {"evidence": [{**EVIDENCE, "factId": "synthetic-invalid-id"}]},
    {"evidence": [{**EVIDENCE, "spanIds": EVIDENCE["spanIds"] * 7}]},
    {"writingSamples": ["one", "two", "three"]},
])
def test_draft_limits_packet_and_redacts_validation_errors(changes):
    with draft_client(draft_app(forbidden_provider_call)) as client:
        response = client.post("/v1/draft", headers=HEADERS, json={**PACKET, **changes})

    assert response.status_code == 422
    assert response.json() == {"detail": "invalid_draft_packet"}


def test_draft_rejects_oversized_body():
    with draft_client(draft_app(forbidden_provider_call)) as client:
        response = client.post(
            "/v1/draft",
            headers={**HEADERS, "Content-Type": "application/json"},
            content=b" " * 32769,
        )
    assert response.status_code == 413


def test_draft_retries_429_within_configured_budget():
    calls = 0

    def provider(_request):
        nonlocal calls
        calls += 1
        if calls == 1:
            return httpx2.Response(429, headers={"Retry-After": "0"})
        return completed_response()

    with draft_client(draft_app(provider, rate_limit_retries=1)) as client:
        assert client.post("/v1/draft", headers=HEADERS, json=PACKET).status_code == 200
    assert calls == 2


def test_draft_surfaces_long_rate_limit_and_redacts_provider_body():
    def provider(_request):
        return httpx2.Response(429, headers={"Retry-After": "120"}, text=PROVIDER_KEY)

    with draft_client(draft_app(provider)) as client:
        response = client.post("/v1/draft", headers=HEADERS, json=PACKET)
    assert response.status_code == 429
    assert response.headers["Retry-After"] == "120"
    assert response.json() == {"detail": "provider_rate_limited"}


def test_draft_deadline_cancels_provider_and_releases_key():
    cancelled = False

    async def provider(_request):
        nonlocal cancelled
        try:
            await asyncio.sleep(60)
        finally:
            cancelled = True

    with draft_client(draft_app(provider, timeout_seconds=0.1)) as client:
        response = client.post("/v1/draft", headers=HEADERS, json=PACKET)
        assert response.status_code == 504
        assert cancelled
        assert client.post("/v1/draft", headers=HEADERS, json=PACKET).status_code == 504


def test_draft_client_disconnect_cancels_provider():
    async def scenario():
        started = asyncio.Event()
        cancelled = asyncio.Event()

        async def provider(_request):
            started.set()
            try:
                await asyncio.sleep(60)
            finally:
                cancelled.set()

        application = draft_app(provider)
        scope = {
            "type": "http",
            "method": "POST",
            "path": "/v1/draft",
            "headers": [
                (name.lower().encode(), value.encode())
                for name, value in {
                    **HEADERS, "Host": "127.0.0.1:8000", "Content-Type": "application/json"
                }.items()
            ],
            "client": ("127.0.0.1", 12345),
            "query_string": b"",
        }
        messages = []

        async def send(message):
            messages.append(message)

        async def receive():
            if not started.is_set():
                return {"type": "http.request", "body": json.dumps(PACKET).encode()}
            return {"type": "http.disconnect"}

        async with application.router.lifespan_context(application):
            # Let the upstream request start before signaling the disconnect.
            request_read = False

            async def receive_with_disconnect():
                nonlocal request_read
                if request_read:
                    await started.wait()
                request_read = True
                return await receive()

            async with asyncio.timeout(2):
                await application(scope, receive_with_disconnect, send)
            assert cancelled.is_set()
            assert not application.state.draft_service.pending
        assert messages[0]["status"] == 499

    asyncio.run(scenario())


@pytest.mark.parametrize(("upstream", "status"), [
    (httpx2.Response(503, text=PROVIDER_KEY), 503),
    (httpx2.Response(200, json={"status": "incomplete"}), 502),
    (completed_response(PROVIDER_KEY), 502),
    (completed_response(json.dumps({**OUTPUT, "extra": PROVIDER_KEY})), 502),
])
def test_draft_redacts_provider_failures(upstream, status):
    with draft_client(draft_app(lambda _: upstream)) as client:
        response = client.post("/v1/draft", headers=HEADERS, json=PACKET)
    assert response.status_code == status
    assert PROVIDER_KEY not in response.text


def test_draft_env_requires_explicit_local_token_and_exact_extension_origin(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", PROVIDER_KEY)
    monkeypatch.delenv("APPLICATION_AGENT_DRAFT_TOKEN", raising=False)
    assert config_from_environment() is None
    monkeypatch.setenv("APPLICATION_AGENT_DRAFT_TOKEN", LOCAL_TOKEN)
    monkeypatch.setenv("APPLICATION_AGENT_EXTENSION_ORIGIN", "*")
    with pytest.raises(RuntimeError, match="Invalid APPLICATION_AGENT_EXTENSION_ORIGIN"):
        config_from_environment()

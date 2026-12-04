import hashlib
import json
import os
from base64 import urlsafe_b64encode
from time import time
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import httpx2
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from pydantic import SecretStr

from app.chatgpt import (
    AUTHORIZE,
    ISSUER,
    JWKS,
    PLAN_PERMISSION,
    RESOURCE,
    REVOKE,
    TOKEN,
)
from app.draft import DraftConfig, config_from_environment
from app.main import create_app
from test_draft import HEADERS, LOCAL_TOKEN, ORIGIN, OUTPUT_TEXT, PACKET, draft_client

CLIENT = "oaiapp_synthetic"
ACCESS = "synthetic-access-token"
ROTATED = "synthetic-rotated-token"
SCOPES = f"openid profile email resource.invoke {PLAN_PERMISSION} offline_access"
USER = "synthetic-user"


class OpenAI:
    def __init__(self):
        self.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        self.calls = []
        self.parameters = {}
        self.scope = SCOPES
        self.nonce = None
        self.email = "synthetic@example.test"
        self.status = "completed"
        self.subject = USER
        self.expires_in = 3600
        self.refresh_denied = False

    def __call__(self, request):
        url = str(request.url)
        self.calls.append(url)
        if url == TOKEN:
            form = {
                key: values[0]
                for key, values in parse_qs(request.content.decode()).items()
            }
            assert form["client_id"] == CLIENT
            assert form["resource"] == RESOURCE
            assert "Authorization" not in request.headers
            if form["grant_type"] == "refresh_token":
                assert form["refresh_token"] == "synthetic-refresh-token"
                if self.refresh_denied:
                    return httpx2.Response(400, json={"error": "invalid_grant"})
                return httpx2.Response(
                    200,
                    json={
                        "access_token": ROTATED,
                        "expires_in": 3600,
                        "token_type": "Bearer",
                        "refresh_token": "rotating-refresh-token",
                    },
                )
            assert form["grant_type"] == "authorization_code"
            assert form["redirect_uri"] == self.parameters["redirect_uri"]
            assert (
                urlsafe_b64encode(
                    hashlib.sha256(form["code_verifier"].encode()).digest()
                )
                .decode()
                .rstrip("=")
                == self.parameters["code_challenge"]
            )
            signed_id = jwt.encode(
                {
                    "iss": ISSUER,
                    "aud": CLIENT,
                    "sub": self.subject,
                    "email": self.email,
                    "exp": int(time()) + 600,
                    "nonce": self.nonce or self.parameters["nonce"],
                },
                self.key,
                algorithm="RS256",
                headers={"kid": "test-key"},
            )
            return httpx2.Response(
                200,
                json={
                    "access_token": ACCESS,
                    "refresh_token": "synthetic-refresh-token",
                    "expires_in": self.expires_in,
                    "token_type": "Bearer",
                    "scope": self.scope,
                    "id_token": signed_id,
                },
            )
        if url == JWKS:
            assert "Authorization" not in request.headers
            key = jwt.algorithms.RSAAlgorithm.to_jwk(
                self.key.public_key(), as_dict=True
            )
            return httpx2.Response(
                200, json={"keys": [{**key, "kid": "test-key", "alg": "RS256"}]}
            )
        if url == REVOKE:
            assert "Authorization" not in request.headers
            assert parse_qs(request.content.decode()) == {
                "client_id": [CLIENT],
                "token": ["synthetic-refresh-token"],
                "token_type_hint": ["refresh_token"],
            }
            return httpx2.Response(200)
        assert (
            request.headers["Authorization"]
            == f"Bearer {ROTATED if self.expires_in == 1 else ACCESS}"
        )
        if url == RESOURCE + "/models":
            return httpx2.Response(
                200,
                json={
                    "models": [
                        {"visibility": "hidden", "slug": "not-for-selection"},
                        {"visibility": "list", "slug": "synthetic-model"},
                    ]
                },
            )
        assert url == RESOURCE + "/responses"
        payload = json.loads(request.content)
        assert payload["store"] is False and payload["stream"] is True
        assert "max_output_tokens" not in payload
        assert payload["model"] == "synthetic-model"
        assert payload["input"] == [
            {"role": "user", "content": json.dumps(PACKET, separators=(",", ":"))}
        ]
        delta = 'data: {"type":"response.output_text.delta","delta":"untrusted partial"}\n\n'
        if self.status == "interrupted":
            return httpx2.Response(200, text=delta)
        if self.status == "limited":
            event = {
                "type": "response.failed",
                "response": {
                    "error": {"code": "subscription_sharing_usage_limit_exceeded"},
                },
            }
        else:
            event = {
                "type": "response.completed",
                "response": {
                    "status": "completed",
                    "output": [
                        {
                            "type": "message",
                            "content": [{"type": "output_text", "text": OUTPUT_TEXT}],
                        },
                    ],
                },
            }
        return httpx2.Response(200, text=delta + f"data: {json.dumps(event)}\n\n")


def make_app(path, provider):
    config = DraftConfig(
        token=SecretStr(LOCAL_TOKEN), origin=ORIGIN, chatgpt_state=path
    )
    return create_app(config, transport=httpx2.MockTransport(provider))


def begin(client, provider):
    response = client.post("/v1/chatgpt/connect", headers=HEADERS)
    assert response.status_code == 200
    assert response.headers["Cache-Control"] == "no-store"
    url = response.json()["url"]
    assert AUTHORIZE + "?" in url
    assert ACCESS not in url
    provider.parameters = {
        key: values[0] for key, values in parse_qs(urlsplit(url).query).items()
    }
    return provider.parameters


def finish(client, parameters, **overrides):
    query = {
        "state": parameters["state"],
        "code": "synthetic-code",
        "client_id": CLIENT,
    }
    return client.get("/auth/callback", params={**query, **overrides})


def status(client):
    return client.post("/v1/provider/status", headers=HEADERS).json()


def request_draft(client, **headers):
    return client.post(
        "/v1/draft",
        headers={**HEADERS, "Idempotency-Key": str(uuid4()), **headers},
        json=PACKET,
    )


def test_chatgpt_is_default_without_api_key(monkeypatch):
    monkeypatch.setenv("APPLICATION_AGENT_DRAFT_TOKEN", LOCAL_TOKEN)
    monkeypatch.setenv("OPENAI_API_KEY", "unused")
    monkeypatch.delenv("APPLICATION_AGENT_DRAFT_PROVIDER", raising=False)
    config = config_from_environment()
    assert config.provider == "chatgpt" and config.api_key is None
    monkeypatch.setenv("APPLICATION_AGENT_DRAFT_PROVIDER", "api-key")
    assert config_from_environment().api_key.get_secret_value() == "unused"
    monkeypatch.delenv("OPENAI_API_KEY")
    with pytest.raises(RuntimeError, match="api-key provider"):
        config_from_environment()


def test_connect_draft_restore_and_disconnect(tmp_path):
    provider = OpenAI()
    path = tmp_path / "state.json"
    with draft_client(make_app(path, provider)) as client:
        assert request_draft(client).status_code == 401
        assert status(client)["state"] == "disconnected"
        params = begin(client, provider)
        assert params["client_id"] == "dynamic_agent_client"
        assert params["agent_name_hint"] == "Application Agent"
        assert params["redirect_uri"] == "http://127.0.0.1:8000/auth/callback"
        assert PLAN_PERMISSION in params["scope"].split()
        assert params["code_challenge_method"] == "S256"
        assert finish(client, params, state="invalid").status_code == 400
        assert provider.calls == []
        assert finish(client, params).status_code == 200
        assert finish(client, params).status_code == 400
        connected = status(client)
        assert connected["email"] == provider.email and ACCESS not in str(connected)
        binding = {
            "X-Application-Agent-Provider": "chatgpt",
            "X-Application-Agent-Connection": connected["connectionId"],
        }
        assert request_draft(client, **binding).json() == {"output": OUTPUT_TEXT}
        assert (
            request_draft(
                client, **{"X-Application-Agent-Provider": "api-key"}
            ).status_code
            == 409
        )
    if os.name == "posix":
        assert path.stat().st_mode & 0o077 == 0

    with draft_client(make_app(path, provider)) as client:
        assert status(client)["state"] == "connected"
        assert request_draft(client, **binding).status_code == 409
        returning = begin(client, provider)
        assert returning["client_id"] == CLIENT
        assert returning["ext_agent_host_id"] == params["ext_agent_host_id"]
        assert "id_token_hint" not in returning
        assert finish(client, returning, client_id="oaiapp_wrong").status_code == 400
        disconnected = client.post("/v1/chatgpt/disconnect", headers=HEADERS).json()
        assert disconnected["state"] == "disconnected"
        assert disconnected["remoteRevocationConfirmed"] is True
        assert provider.calls.count(REVOKE) == 1
        assert request_draft(client).status_code == 401
        assert ACCESS not in path.read_text()
        assert begin(client, provider)["client_id"] == CLIENT


@pytest.mark.parametrize(
    ("change", "callback_status", "draft_status"),
    [
        ("no_consent", 200, 403),
        ("wrong_nonce", 502, 401),
    ],
)
def test_identity_and_consent_are_independent(
    tmp_path, change, callback_status, draft_status
):
    provider = OpenAI()
    if change == "wrong_nonce":
        provider.nonce = "wrong"
    else:
        provider.scope = "openid profile email"
    with draft_client(make_app(tmp_path / "state.json", provider)) as client:
        assert client.post("/v1/chatgpt/connect").status_code == 401
        assert (
            client.post(
                "/v1/chatgpt/connect",
                headers={**HEADERS, "Origin": "https://untrusted.test"},
            ).status_code
            == 403
        )
        response = finish(client, begin(client, provider))
        assert response.status_code == callback_status
        assert request_draft(client).status_code == draft_status
        assert RESOURCE + "/responses" not in provider.calls


def test_refresh_once_and_reject_partial_or_limit_reports(tmp_path):
    provider = OpenAI()
    provider.expires_in = 1
    path = tmp_path / "state.json"
    with draft_client(make_app(path, provider)) as client:
        assert finish(client, begin(client, provider)).status_code == 200
        provider.status = "interrupted"
        assert request_draft(client).status_code == 502
        provider.status = "limited"
        assert request_draft(client).json() == {
            "detail": "chatgpt_plan_usage_unavailable"
        }
        provider.status = "completed"
        assert request_draft(client).json() == {"output": OUTPUT_TEXT}
        assert provider.calls.count(TOKEN) == 2
        assert provider.calls.count(RESOURCE + "/models") == 1
        assert (
            json.loads(path.read_text())["registration"]["tokens"]["refresh_token"]
            == "rotating-refresh-token"
        )


def test_terminal_refresh_failure_clears_tokens_and_reuses_registration(tmp_path):
    provider = OpenAI()
    provider.expires_in = 1
    provider.refresh_denied = True
    path = tmp_path / "state.json"
    with draft_client(make_app(path, provider)) as client:
        assert finish(client, begin(client, provider)).status_code == 200
        assert request_draft(client).status_code == 401
        assert request_draft(client).status_code == 401
        assert provider.calls.count(TOKEN) == 2
        assert ACCESS not in path.read_text()
        assert begin(client, provider)["client_id"] == CLIENT
        assert RESOURCE + "/responses" not in provider.calls

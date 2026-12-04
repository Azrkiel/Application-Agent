"""Local, single-user Sign in with ChatGPT provider."""

import asyncio
import base64
import hashlib
import os
import re
import secrets
import stat
import tempfile
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from time import time
from typing import Annotated
from urllib.parse import urlencode
from uuid import uuid4

import httpx2
import jwt
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError

ISSUER = "https://auth.openai.com"
AUTHORIZE = ISSUER + "/api/accounts/authorize"
TOKEN = ISSUER + "/api/accounts/oauth/token"
REVOKE = ISSUER + "/api/accounts/oauth/revoke"
JWKS = ISSUER + "/.well-known/jwks.json"
RESOURCE = "https://api.openai.com/v1"
CALLBACK_PATH = "/auth/callback"
PLAN_PERMISSION = "chatgpt.tokens.use.direct"
SCOPES = f"openid profile email offline_access resource.invoke {PLAN_PERMISSION}"
ISSUED_CLIENT = re.compile(r"oaiapp_[A-Za-z0-9_-]{1,160}")
Bearer = Annotated[str, Field(min_length=1, max_length=16_384, pattern=r"^[!-~]+$")]


class OAuthTokens(BaseModel):
    model_config = ConfigDict(hide_input_in_errors=True, strict=True)
    access_token: Bearer | None = Field(default=None, repr=False)
    refresh_token: Bearer | None = Field(default=None, repr=False)
    id_token: Bearer | None = Field(default=None, repr=False)
    expires_in: Annotated[int, Field(ge=0, le=31_536_000)] = 0
    token_type: str | None = None
    scope: str | None = None


class Registration(BaseModel):
    model_config = ConfigDict(hide_input_in_errors=True)
    client_id: str
    subject: str
    email: str | None
    tokens: OAuthTokens | None = Field(repr=False)
    expires_at: float

    def permits_drafting(self) -> bool:
        return bool(
            self.tokens
            and self.tokens.access_token
            and {PLAN_PERMISSION, "resource.invoke"}
            <= set((self.tokens.scope or "").split())
        )


class LocalIdentity(BaseModel):
    model_config = ConfigDict(hide_input_in_errors=True)
    host_id: str
    registration: Registration | None = None


@dataclass(frozen=True)
class Attempt:
    state: str
    nonce: str
    verifier: str
    redirect: str
    expires_at: float
    previous: Registration | None


@contextmanager
def identity_lock(path: Path):
    """Allow one service process per credential file, including across ports."""
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd = os.open(
        path.with_name(path.name + ".lock"),
        os.O_RDWR | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0),
        0o600,
    )
    try:
        if os.name == "nt":
            import msvcrt

            msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield
    finally:
        os.close(fd)


def read_identity(path: Path) -> LocalIdentity:
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0))
    except FileNotFoundError:
        identity = LocalIdentity(host_id=uuid4().urn)
        save_identity(path, identity)
        return identity
    with os.fdopen(fd, "rb") as file:
        info = os.fstat(file.fileno())
        if not stat.S_ISREG(info.st_mode) or (
            os.name == "posix" and (info.st_uid != os.getuid() or info.st_mode & 0o077)
        ):
            raise RuntimeError(
                "ChatGPT credentials must be an owner-only regular file."
            )
        try:
            return LocalIdentity.model_validate_json(file.read(131_073))
        except ValidationError:
            raise RuntimeError("Invalid local ChatGPT credential file.") from None


def save_identity(path: Path, identity: LocalIdentity):
    fd, name = tempfile.mkstemp(dir=path.parent, prefix=".chatgpt-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as file:
            file.write(identity.model_dump_json())
            file.flush()
            os.fsync(file.fileno())
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


class ChatGPTSession:
    def __init__(self, path: Path, client: httpx2.AsyncClient):
        self.path = path
        self.client = client
        self.identity = read_identity(path)
        self.pending: Attempt | None = None
        self.retry_client_id: str | None = None
        self.lock = asyncio.Lock()
        self.reauth = False
        self.revision = 0
        self.connection_id = uuid4().hex
        self.model: str | None = None

    def status(self):
        account = self.identity.registration
        state = "disconnected"
        if account and account.tokens:
            if self.reauth:
                state = "reauthorize"
            elif account.permits_drafting():
                state = "connected"
            else:
                state = "permission_required"
        return {
            "provider": "chatgpt",
            "state": state,
            "email": account.email if account and account.tokens else None,
            "connectionId": self.connection_id if state == "connected" else None,
        }

    async def begin(self, redirect: str) -> str:
        async with self.lock:
            account = self.identity.registration
            attempt = Attempt(
                secrets.token_urlsafe(32),
                secrets.token_urlsafe(32),
                secrets.token_urlsafe(64),
                redirect,
                time() + 300,
                account,
            )
            self.pending = attempt
            params = {
                "client_id": (
                    account.client_id
                    if account
                    else self.retry_client_id or "dynamic_agent_client"
                ),
                "ext_agent_host_id": self.identity.host_id,
                "response_type": "code",
                "redirect_uri": attempt.redirect,
                "scope": SCOPES,
                "resource": RESOURCE,
                "state": attempt.state,
                "nonce": attempt.nonce,
                "code_challenge_method": "S256",
                "code_challenge": base64.urlsafe_b64encode(
                    hashlib.sha256(attempt.verifier.encode("ascii")).digest()
                )
                .decode("ascii")
                .rstrip("="),
            }
            if account is None and self.retry_client_id is None:
                params["agent_name_hint"] = "Application Agent"
            elif account and not account.permits_drafting():
                params["prompt"] = "consent"
            return AUTHORIZE + "?" + urlencode(params)

    def replace(self, registration: Registration | None):
        identity = self.identity.model_copy(update={"registration": registration})
        save_identity(self.path, identity)
        self.identity = identity

    async def finish(self, redirect: str, params):
        async with self.lock:
            attempt = self.pending
            state = params.get("state", "")
            if (
                not attempt
                or attempt.redirect != redirect
                or attempt.expires_at <= time()
                or not secrets.compare_digest(state.encode(), attempt.state.encode())
                or any(
                    len(params.getlist(name)) > 1
                    for name in ("state", "code", "client_id", "error")
                )
            ):
                raise HTTPException(400, "invalid_chatgpt_callback")
            self.pending = None
            if params.get("error"):
                raise HTTPException(400, "chatgpt_sign_in_declined")
            code = params.get("code", "")
            expected = (
                attempt.previous.client_id if attempt.previous else self.retry_client_id
            )
            client_id = params.get("client_id", expected)
            if not code or not client_id or not ISSUED_CLIENT.fullmatch(client_id):
                raise HTTPException(400, "invalid_chatgpt_callback")
            if expected and expected != client_id:
                raise HTTPException(400, "chatgpt_account_changed")

            try:
                tokens = await self.exchange(
                    grant_type="authorization_code",
                    client_id=client_id,
                    code=code,
                    code_verifier=attempt.verifier,
                    redirect_uri=attempt.redirect,
                )
            except HTTPException as error:
                if not attempt.previous and error.status_code == 401:
                    self.retry_client_id = client_id
                raise
            claims = await self.verify_identity(
                tokens.id_token, client_id, attempt.nonce
            )
            if attempt.previous and attempt.previous.subject != claims["sub"]:
                raise HTTPException(400, "chatgpt_account_changed")
            registration = Registration(
                client_id=client_id,
                subject=claims["sub"],
                email=claims.get("email")
                if isinstance(claims.get("email"), str)
                else None,
                tokens=tokens,
                expires_at=time() + tokens.expires_in,
            )
            self.replace(registration)
            self.retry_client_id = None
            self.reauth = False
            self.revision += 1
            self.connection_id = uuid4().hex
            self.model = None

    async def verify_identity(self, token: str | None, audience: str, nonce: str):
        try:
            if not token:
                raise ValueError
            header = jwt.get_unverified_header(token)
            key_id = header.get("kid")
            if (
                header.get("alg") != "RS256"
                or not isinstance(key_id, str)
                or not key_id
            ):
                raise ValueError
            response = await self.client.get(JWKS)
            response.raise_for_status()
            keys = jwt.PyJWKSet.from_dict(response.json()).keys
            key = next(k for k in keys if k.key_id == key_id and k.key_type == "RSA")
            claims = jwt.decode(
                token,
                key.key,
                algorithms=["RS256"],
                issuer=ISSUER,
                audience=audience,
                options={"require": ["exp", "iss", "aud", "sub", "nonce"]},
            )
            if (
                claims["nonce"] != nonce
                or not claims["sub"]
                or (
                    isinstance(claims["aud"], list)
                    and len(claims["aud"]) > 1
                    and claims.get("azp") != audience
                )
            ):
                raise ValueError
            return claims
        except (jwt.PyJWTError, ValueError, TypeError, StopIteration, httpx2.HTTPError):
            raise HTTPException(502, "invalid_chatgpt_identity") from None

    async def exchange(self, **form: str) -> OAuthTokens:
        try:
            response = await self.client.post(
                TOKEN, data={**form, "resource": RESOURCE}
            )
            if response.status_code in {400, 401} and response.json().get("error") in {
                "invalid_grant",
                "invalid_refresh_token",
                "token_expired",
                "refresh_token_expired",
                "refresh_token_invalidated",
                "refresh_token_reused",
            }:
                raise HTTPException(401, "chatgpt_sign_in_required")
            response.raise_for_status()
            tokens = OAuthTokens.model_validate_json(response.content)
            if tokens.access_token and (tokens.token_type or "").casefold() != "bearer":
                raise ValueError
            return tokens
        except (httpx2.HTTPError, ValueError, AttributeError):
            raise HTTPException(502, "chatgpt_auth_unavailable") from None

    async def disconnect(self):
        async with self.lock:
            account = self.identity.registration
            self.pending = None
            self.retry_client_id = None
            self.revision += 1
            self.connection_id = uuid4().hex
            self.model = None
            self.reauth = True
            revoked = not (account and account.tokens and account.tokens.access_token)
            if account and account.tokens and account.tokens.refresh_token:
                for delay in (0, 0.5):
                    if delay:
                        await asyncio.sleep(delay)
                    try:
                        response = await self.client.post(
                            REVOKE,
                            timeout=4,
                            data={
                                "token": account.tokens.refresh_token,
                                "token_type_hint": "refresh_token",
                                "client_id": account.client_id,
                            },
                        )
                        revoked = response.status_code == 200
                        if response.status_code < 500:
                            break
                    except httpx2.RequestError:
                        revoked = False
            if account:
                self.replace(
                    account.model_copy(update={"tokens": None, "expires_at": 0.0})
                )
            self.reauth = False
            return revoked

    def require_plan(self):
        account = self.identity.registration
        if not account or not account.tokens or self.reauth:
            raise HTTPException(401, "chatgpt_sign_in_required")
        if not account.permits_drafting():
            raise HTTPException(403, "chatgpt_plan_permission_required")
        return account

    async def authorize_draft(self, revision: int, configured_model: str | None):
        async with self.lock:
            if revision != self.revision:
                raise HTTPException(409, "chatgpt_connection_changed")
            account = self.require_plan()
            if account.expires_at <= time() + 60:
                if not account.tokens.refresh_token:
                    self.reauth = True
                    raise HTTPException(401, "chatgpt_sign_in_required")
                try:
                    refreshed = await self.exchange(
                        grant_type="refresh_token",
                        client_id=account.client_id,
                        refresh_token=account.tokens.refresh_token,
                    )
                    if not refreshed.access_token:
                        self.reauth = True
                        raise HTTPException(401, "chatgpt_sign_in_required")
                except HTTPException as error:
                    if error.status_code == 401:
                        self.reauth = True
                        self.replace(
                            account.model_copy(
                                update={"tokens": None, "expires_at": 0.0}
                            )
                        )
                    raise
                tokens = refreshed.model_copy(
                    update={
                        "refresh_token": refreshed.refresh_token
                        or account.tokens.refresh_token,
                        "id_token": account.tokens.id_token,
                        "scope": account.tokens.scope
                        if refreshed.scope is None
                        else refreshed.scope,
                    }
                )
                self.replace(
                    account.model_copy(
                        update={
                            "tokens": tokens,
                            "expires_at": time() + tokens.expires_in,
                        }
                    )
                )
                account = self.require_plan()
            headers = {"Authorization": f"Bearer {account.tokens.access_token}"}
            if not self.model:
                response = await self.client.get(f"{RESOURCE}/models", headers=headers)
                if response.status_code == 401:
                    self.reauth = True
                    raise HTTPException(401, "chatgpt_sign_in_required")
                if response.status_code != 200:
                    raise HTTPException(503, "chatgpt_models_unavailable")
                try:
                    available = [
                        entry["slug"]
                        for entry in response.json()["models"]
                        if entry.get("visibility") == "list"
                        and re.fullmatch(
                            r"[a-zA-Z0-9_.:-]{1,100}", entry.get("slug", "")
                        )
                    ]
                except (KeyError, ValueError, TypeError, AttributeError):
                    raise HTTPException(502, "invalid_chatgpt_model_catalog") from None
                selected = configured_model or (available[0] if available else None)
                if selected not in available:
                    raise HTTPException(503, "chatgpt_model_unavailable")
                self.model = selected
            return headers, self.model

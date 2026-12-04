import httpx2
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .draft import DraftConfig, config_from_environment, draft_lifespan, router
from .models import HealthResponse


def create_app(
    config: DraftConfig | None = None, *, transport: httpx2.AsyncBaseTransport | None = None
) -> FastAPI:
    application = FastAPI(
        title="Application Agent API", lifespan=draft_lifespan(config, transport)
    )
    if config and config.origin:
        application.add_middleware(
            CORSMiddleware,
            allow_origins=[config.origin],
            allow_methods=["POST"],
            allow_headers=[
                "Authorization", "Content-Type", "Idempotency-Key",
                "X-Application-Agent-Provider", "X-Application-Agent-Connection",
            ],
            expose_headers=["Retry-After"],
        )
    application.include_router(router)

    @application.get("/health", response_model=HealthResponse)
    def health() -> HealthResponse:
        return HealthResponse(status="ok")

    return application


app = create_app(config_from_environment())

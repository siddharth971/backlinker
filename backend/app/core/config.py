from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = "LinkPilot"
    app_env: Literal["development", "test", "production"] = "development"
    api_v1_prefix: str = "/api/v1"
    debug: bool = False

    # PostgreSQL
    database_url: str = (
        "postgresql+asyncpg://linkpilot:linkpilot_dev_password@localhost:5432/linkpilot"
    )
    database_sync_url: str = (
        "postgresql+psycopg://linkpilot:linkpilot_dev_password@localhost:5432/linkpilot"
    )
    db_pool_size: int = 10
    db_max_overflow: int = 20

    # Redis & Celery
    redis_url: str = "redis://localhost:6379/0"
    celery_broker_url: str = "redis://localhost:6379/1"
    celery_result_backend: str = "redis://localhost:6379/2"
    task_execution_mode: Literal["celery", "inline"] = "celery"

    # Security & JWT
    jwt_secret_key: str = "dev-insecure-change-me-in-production-at-least-32-bytes"
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 15
    refresh_token_expire_days: int = 14
    email_verification_expire_hours: int = 24
    password_reset_expire_hours: int = 2
    refresh_cookie_name: str = "linkpilot_refresh_token"
    cookie_secure: bool = False
    cookie_samesite: Literal["lax", "strict", "none"] = "lax"

    # CORS & Frontend
    frontend_url: str = "http://localhost:3000"
    cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: [
            "http://localhost",
            "http://127.0.0.1",
            "http://localhost:3000",
            "http://127.0.0.1:3000",
        ]
    )

    # Crawler & Verification Safety
    crawler_user_agent: str = "LinkPilotBot/1.0 (+https://linkpilot.local/bot)"
    crawler_max_response_bytes: int = 5 * 1024 * 1024
    crawler_timeout_seconds: float = 12.0
    crawler_default_max_pages: int = 250
    crawler_default_max_depth: int = 4
    crawler_default_concurrency: int = 4
    crawler_default_delay_seconds: float = 1.0
    ssrf_allow_private_network: bool = False

    # Email Delivery (local log mode or self-hosted SMTP — never external AI/SEO APIs)
    email_delivery_mode: Literal["log", "smtp"] = "log"
    smtp_host: str = "localhost"
    smtp_port: int = 1025
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from_email: str = "noreply@linkpilot.local"

    # Rate Limiting & Storage
    rate_limit_auth_per_minute: int = 20
    rate_limit_api_per_minute: int = 120
    storage_dir: Path = Path("./storage")

    @field_validator("cors_origins", mode="before")
    @classmethod
    def parse_cors_origins(cls, value: str | list[str]) -> list[str]:
        if isinstance(value, str):
            stripped = value.strip()
            if stripped.startswith("["):
                import json

                loaded = json.loads(stripped)
                return [str(item).strip() for item in loaded if str(item).strip()]
            return [item.strip() for item in stripped.split(",") if item.strip()]
        return value

    @field_validator("jwt_secret_key")
    @classmethod
    def validate_jwt_secret(cls, value: str) -> str:
        if len(value) < 32:
            raise ValueError("JWT_SECRET_KEY must be at least 32 characters long.")
        return value

    def validate_production_safety(self) -> None:
        if self.app_env == "production":
            if "change-me" in self.jwt_secret_key or "dev-insecure" in self.jwt_secret_key:
                raise RuntimeError("Refusing to start in production with a default JWT_SECRET_KEY.")
            if self.ssrf_allow_private_network:
                raise RuntimeError("SSRF_ALLOW_PRIVATE_NETWORK must be false in production.")


@lru_cache
def get_settings() -> Settings:
    return Settings()

"""Settings from environment variables. Startup fails loudly on missing or weak secrets."""

from functools import cached_property
from typing import Annotated, Literal

from psycopg.conninfo import make_conninfo
from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class DbSettings(BaseSettings):
    """Connection settings, shared by the API and the migrate command (they log in as different roles)."""

    model_config = SettingsConfigDict(extra="ignore", frozen=True)

    db_host: str = "localhost"
    db_port: int = Field(5432, ge=1, le=65535)
    db_name: str = "tracker"
    db_user: str
    db_password: SecretStr
    db_sslmode: Literal["disable", "allow", "prefer", "require", "verify-ca", "verify-full"] = "prefer"
    db_connect_timeout_s: int = Field(5, ge=1, le=60)
    db_statement_timeout_ms: int = Field(5000, ge=100, le=600_000)
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"

    @cached_property
    def conninfo(self) -> str:
        """libpq connection string; make_conninfo quotes values, so any password works."""
        return make_conninfo(
            host=self.db_host,
            port=self.db_port,
            dbname=self.db_name,
            user=self.db_user,
            password=self.db_password.get_secret_value(),
            sslmode=self.db_sslmode,
            connect_timeout=self.db_connect_timeout_s,
            application_name="tracker-api",
            options=f"-c statement_timeout={self.db_statement_timeout_ms} -c search_path=tracker",
        )


class ApiSettings(DbSettings):
    """API settings. API_TOKEN is the only credential clients use (Authorization: Bearer ...)."""

    api_token: SecretStr
    # Exact origins allowed by CORS, comma separated, e.g. "https://user.github.io,http://localhost:5173".
    cors_origins: Annotated[list[str], NoDecode] = Field(default_factory=list)
    max_body_bytes: int = Field(1_048_576, ge=1024, le=16_777_216)
    history_keep: int = Field(50, ge=0, le=10_000)
    db_pool_min: int = Field(1, ge=1, le=20)
    db_pool_max: int = Field(5, ge=1, le=20)
    # Failed-auth throttling per client IP.
    auth_max_failures: int = Field(10, ge=1, le=1000)
    auth_window_s: int = Field(300, ge=1, le=86_400)
    enable_docs: bool = False

    @field_validator("api_token")
    @classmethod
    def _strong_token(cls, v: SecretStr) -> SecretStr:
        token = v.get_secret_value()
        if len(token) < 32:
            raise ValueError("API_TOKEN must be at least 32 characters (e.g. `openssl rand -hex 32`)")
        if len(token) > 512 or not token.isascii() or not token.isprintable() or " " in token:
            raise ValueError("API_TOKEN must be printable ASCII without spaces, at most 512 characters")
        return v

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_origins(cls, v: object) -> object:
        if isinstance(v, str):
            return [o.strip().rstrip("/") for o in v.split(",") if o.strip()]
        return v

    @field_validator("cors_origins")
    @classmethod
    def _valid_origins(cls, v: list[str]) -> list[str]:
        for origin in v:
            if origin == "*" or not origin.startswith(("https://", "http://localhost", "http://127.0.0.1")):
                raise ValueError(f"CORS origin {origin!r} must be an exact https:// origin (or http://localhost)")
        return v

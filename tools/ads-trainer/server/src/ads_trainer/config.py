"""Settings from environment variables or server/.env (see .env.example)."""

from pathlib import Path
from urllib.parse import urlsplit
from uuid import UUID

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

TOOL = Path(__file__).resolve().parents[3]  # tools/ads-trainer


class Settings(BaseSettings):
    # hide_input_in_errors: a startup error must not print the secret.
    model_config = SettingsConfigDict(env_file=TOOL / "server" / ".env", extra="ignore", hide_input_in_errors=True)

    # Where pps-access-manager runs, and the client ID of this project in its dashboard.
    pps_url: str = "https://oauth-dev.piffels.ch"
    pps_client_id: UUID
    # Signs the login cookie. No default on purpose: whoever knows it can sign in as anyone.
    session_secret: str = Field(min_length=32)
    session_hours: int = Field(default=12, ge=1)

    port: int = 3000
    # Only this computer by default. The Docker image sets 0.0.0.0.
    bind: str = "127.0.0.1"
    # The address in the browser. "<public_url>/callback" must be registered in pps-access-manager.
    public_url: str = "http://localhost:3000"
    ads_db: Path = TOOL / "server" / "data" / "ads.db"

    @field_validator("pps_url", "public_url")
    @classmethod
    def _origin(cls, value: str) -> str:
        parts = urlsplit(value)
        if parts.scheme not in ("http", "https") or not parts.hostname:
            raise ValueError("must be an http(s) address")
        return value.rstrip("/")

    @property
    def https(self) -> bool:
        return self.public_url.startswith("https://")

    @property
    def host(self) -> str:
        return urlsplit(self.public_url).hostname or ""

"""Login through pps-access-manager (OAuth 2.0 code flow with PKCE, see its docs/connect-a-project.md).

Its tokens are only used once, to ask who the user is. After that this app's own signed session cookie counts.
"""

from typing import Annotated
from uuid import UUID

import httpx2
from authlib.integrations.starlette_client import OAuth, OAuthError
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, ValidationError
from starlette.middleware.sessions import SessionMiddleware

from .config import Settings


class User(BaseModel):
    id: UUID  # stable, unlike the name
    username: str


def current_user(request: Request) -> User:
    try:
        return User.model_validate(request.session.get("user"))
    except ValidationError:
        raise HTTPException(401, "Nicht angemeldet") from None


def signed_in(request: Request) -> bool:
    try:
        current_user(request)
    except HTTPException:
        return False
    return True


CurrentUser = Annotated[User, Depends(current_user)]


def add_login(app: FastAPI, settings: Settings) -> None:
    app.add_middleware(
        SessionMiddleware,
        secret_key=settings.session_secret,
        session_cookie="ads_trainer_session",  # localhost shares cookies between ports
        max_age=settings.session_hours * 3600,  # counted from the login, not extended
        https_only=settings.https,
    )
    oauth: OAuth = OAuth()
    pps = oauth.register(
        "pps",
        client_id=str(settings.pps_client_id),
        authorize_url=f"{settings.pps_url}/auth/authorize",
        access_token_url=f"{settings.pps_url}/auth/token",
        client_kwargs={"code_challenge_method": "S256", "token_endpoint_auth_method": "none", "timeout": 10},
    )
    router = APIRouter()

    @router.get("/login")
    async def login(request: Request) -> Response:
        return await pps.authorize_redirect(request, f"{settings.public_url}/callback")

    @router.get("/callback")
    async def callback(request: Request) -> Response:
        try:
            token = await pps.authorize_access_token(request)
            answer = await pps.get(f"{settings.pps_url}/users/me", token=token)
            answer.raise_for_status()
            user = User.model_validate(answer.json())
        except OAuthError, httpx2.HTTPError, ValueError:
            return RedirectResponse(f"{settings.public_url}/?login=failed", 303)
        request.session.clear()
        request.session["user"] = user.model_dump(mode="json")
        return RedirectResponse(f"{settings.public_url}/", 303)

    @router.post("/logout", status_code=204)
    def logout(request: Request) -> None:
        """Ends the session here. The one at pps-access-manager is separate and continues."""
        request.session.clear()

    app.include_router(router)

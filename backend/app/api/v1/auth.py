from __future__ import annotations

from fastapi import APIRouter, Cookie, Depends, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.core.config import get_settings
from app.core.exceptions import AppError
from app.core.rate_limit import rate_limit_dependency
from app.db.models.auth import User
from app.db.session import get_db
from app.schemas.auth import (
    AuthUserResponse,
    ForgotPasswordRequest,
    LoginRequest,
    RefreshRequest,
    RegisterRequest,
    RegisterResponse,
    ResendVerificationRequest,
    ResetPasswordRequest,
    TokenResponse,
    VerifyEmailRequest,
)
from app.schemas.common import MessageResponse
from app.services import auth_service

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _set_refresh_cookie(response: Response, refresh_token: str) -> None:
    settings = get_settings()
    response.set_cookie(
        key=settings.refresh_cookie_name,
        value=refresh_token,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        max_age=settings.refresh_token_expire_days * 86400,
        path="/api/v1/auth",
    )


def _clear_refresh_cookie(response: Response) -> None:
    settings = get_settings()
    response.delete_cookie(
        key=settings.refresh_cookie_name,
        path="/api/v1/auth",
    )


@router.post(
    "/register",
    response_model=RegisterResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit_dependency("auth_register"))],
)
async def register(
    payload: RegisterRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> RegisterResponse:
    user_payload = await auth_service.register_user(
        db,
        email=payload.email,
        password=payload.password,
        full_name=payload.full_name,
        organization_name=payload.organization_name,
        request=request,
    )
    return RegisterResponse(
        user=user_payload,
        verification_required=True,
        message="Account created. Please check your verification link to confirm your email.",
    )


@router.post(
    "/login",
    response_model=TokenResponse,
    dependencies=[Depends(rate_limit_dependency("auth_login"))],
)
async def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> TokenResponse:
    token_response, raw_refresh = await auth_service.login_user(
        db,
        email=payload.email,
        password=payload.password,
        request=request,
    )
    _set_refresh_cookie(response, raw_refresh)
    return token_response


@router.post("/refresh", response_model=TokenResponse)
async def refresh(
    request: Request,
    response: Response,
    payload: RefreshRequest | None = None,
    cookie_refresh: str | None = Cookie(default=None, alias="linkpilot_refresh_token"),
    db: AsyncSession = Depends(get_db),
) -> TokenResponse:
    raw_token = (
        payload.refresh_token if payload and payload.refresh_token else None
    ) or cookie_refresh
    if not raw_token:
        raise AppError(
            code="refresh_token_missing",
            message="Refresh token cookie or body parameter is required.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )

    token_response, new_refresh = await auth_service.rotate_refresh_token(
        db,
        raw_refresh_token=raw_token,
        request=request,
    )
    _set_refresh_cookie(response, new_refresh)
    return token_response


@router.post("/logout", response_model=MessageResponse)
async def logout(
    request: Request,
    response: Response,
    payload: RefreshRequest | None = None,
    cookie_refresh: str | None = Cookie(default=None, alias="linkpilot_refresh_token"),
    db: AsyncSession = Depends(get_db),
) -> MessageResponse:
    raw_token = (
        payload.refresh_token if payload and payload.refresh_token else None
    ) or cookie_refresh
    await auth_service.revoke_refresh_token(db, raw_refresh_token=raw_token, request=request)
    _clear_refresh_cookie(response)
    return MessageResponse(message="Logged out successfully.")


@router.post("/verify-email", response_model=MessageResponse)
async def verify_email(
    payload: VerifyEmailRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> MessageResponse:
    await auth_service.verify_email_token(db, raw_token=payload.token, request=request)
    return MessageResponse(message="Email verified successfully.")


@router.post(
    "/resend-verification",
    response_model=MessageResponse,
    dependencies=[Depends(rate_limit_dependency("auth_resend_verification", limit=10))],
)
async def resend_verification(
    payload: ResendVerificationRequest,
    db: AsyncSession = Depends(get_db),
) -> MessageResponse:
    await auth_service.resend_verification_email(db, email=payload.email)
    return MessageResponse(
        message="If the account exists and is unverified, a verification email has been sent."
    )


@router.post(
    "/forgot-password",
    response_model=MessageResponse,
    dependencies=[Depends(rate_limit_dependency("auth_forgot_password", limit=10))],
)
async def forgot_password(
    payload: ForgotPasswordRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> MessageResponse:
    await auth_service.request_password_reset(db, email=payload.email, request=request)
    return MessageResponse(
        message="If an account with that email exists, password reset instructions were sent."
    )


@router.post(
    "/reset-password",
    response_model=MessageResponse,
    dependencies=[Depends(rate_limit_dependency("auth_reset_password", limit=10))],
)
async def reset_password(
    payload: ResetPasswordRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> MessageResponse:
    await auth_service.reset_password_with_token(
        db,
        raw_token=payload.token,
        new_password=payload.new_password,
        request=request,
    )
    return MessageResponse(message="Password has been reset successfully.")


@router.get("/me", response_model=AuthUserResponse)
async def me(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> AuthUserResponse:
    return await auth_service.load_auth_user_response(db, current_user)

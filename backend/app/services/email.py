from __future__ import annotations

import asyncio
import smtplib
from dataclasses import dataclass
from email.message import EmailMessage

from app.core.config import get_settings
from app.core.logging import get_logger

logger = get_logger(__name__)


@dataclass(frozen=True)
class DispatchedEmail:
    to_email: str
    subject: str
    body: str
    token: str | None = None


class LocalEmailDispatcher:
    """Dispatches transactional auth/invite emails via local SMTP or structured log outbox."""

    def __init__(self) -> None:
        self.outbox: list[DispatchedEmail] = []

    def clear_outbox(self) -> None:
        self.outbox.clear()

    def _send_smtp_sync(self, to_email: str, subject: str, body: str) -> None:
        settings = get_settings()
        msg = EmailMessage()
        msg["From"] = settings.smtp_from_email
        msg["To"] = to_email
        msg["Subject"] = subject
        msg.set_content(body)

        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as client:
            if settings.smtp_user and settings.smtp_password:
                client.starttls()
                client.login(settings.smtp_user, settings.smtp_password)
            client.send_message(msg)

    async def send(
        self, *, to_email: str, subject: str, body: str, token_for_test_outbox: str | None = None
    ) -> None:
        settings = get_settings()
        if settings.app_env == "test":
            self.outbox.append(
                DispatchedEmail(
                    to_email=to_email,
                    subject=subject,
                    body=body,
                    token=token_for_test_outbox,
                )
            )
            return

        if settings.email_delivery_mode == "smtp":
            await asyncio.to_thread(self._send_smtp_sync, to_email, subject, body)
            logger.info("email_sent_smtp", to_email=to_email, subject=subject)
            return

        logger.info("email_logged_local_dev", to_email=to_email, subject=subject, body=body)

    async def send_verification_email(self, *, to_email: str, token: str) -> None:
        settings = get_settings()
        verify_url = f"{settings.frontend_url}/verify-email?token={token}"
        await self.send(
            to_email=to_email,
            subject="Verify your LinkPilot email address",
            body=(f"Welcome to LinkPilot.\n\nVerify your email by opening: {verify_url}\n"),
            token_for_test_outbox=token,
        )

    async def send_password_reset_email(self, *, to_email: str, token: str) -> None:
        settings = get_settings()
        reset_url = f"{settings.frontend_url}/reset-password?token={token}"
        await self.send(
            to_email=to_email,
            subject="Reset your LinkPilot password",
            body=(
                "A password reset was requested for your LinkPilot account.\n\n"
                f"Reset your password here: {reset_url}\n"
            ),
            token_for_test_outbox=token,
        )

    async def send_organization_invite(
        self, *, to_email: str, organization_name: str, role: str, token: str
    ) -> None:
        settings = get_settings()
        invite_url = f"{settings.frontend_url}/invitations/{token}"
        await self.send(
            to_email=to_email,
            subject=f"Invitation to join {organization_name} on LinkPilot",
            body=(
                f"You have been invited to join {organization_name} as {role}.\n\n"
                f"Accept the invitation here: {invite_url}\n"
            ),
            token_for_test_outbox=token,
        )


email_dispatcher = LocalEmailDispatcher()

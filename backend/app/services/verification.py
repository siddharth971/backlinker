from __future__ import annotations

import asyncio
from collections.abc import Callable
from dataclasses import dataclass

import dns.exception
import dns.resolver
import httpx
from bs4 import BeautifulSoup

from app.core.ssrf import SSRFError, safe_http_get


@dataclass(frozen=True)
class VerificationAttemptResult:
    verified: bool
    failure_reason: str | None = None


def build_verification_target_and_instructions(
    domain: str, method: str, token: str
) -> tuple[str, str]:
    """Return (expected_target, human_instructions) for a domain verification method."""
    if method == "dns_txt":
        host = f"_linkpilot-verification.{domain}"
        return (
            host,
            f"Add a DNS TXT record on '{host}' (or apex '{domain}') with value '{token}'.",
        )
    if method == "html_file":
        url = f"https://{domain}/{token}.html"
        return (
            url,
            f"Upload an HTML file at '{url}' whose body contains '{token}'.",
        )
    if method == "html_meta":
        url = f"https://{domain}/"
        return (
            url,
            (
                f'Add <meta name="linkpilot-verification" content="{token}" /> '
                f"inside <head> on '{url}'."
            ),
        )
    raise ValueError(f"Unsupported verification method: {method}")


def _query_dns_txt_sync(hostname: str) -> list[str]:
    resolver = dns.resolver.Resolver()
    resolver.lifetime = 5.0
    answers = resolver.resolve(hostname, "TXT")
    records: list[str] = []
    for rdata in answers:
        joined = "".join(
            part.decode("utf-8", errors="ignore") if isinstance(part, bytes) else str(part)
            for part in rdata.strings
        )
        records.append(joined.strip())
    return records


async def verify_dns_txt(
    domain: str,
    token: str,
    txt_lookup: Callable[[str], list[str]] | None = None,
) -> VerificationAttemptResult:
    """Verify domain ownership via DNS TXT record on _linkpilot-verification.<domain> or apex."""
    candidates = [f"_linkpilot-verification.{domain}", domain]
    errors: list[str] = []
    for host in candidates:
        try:
            records = (
                txt_lookup(host)
                if txt_lookup is not None
                else await asyncio.to_thread(_query_dns_txt_sync, host)
            )
            if any(token in rec for rec in records):
                return VerificationAttemptResult(verified=True)
        except (dns.exception.DNSException, OSError) as exc:
            errors.append(f"{host}: {exc}")

    reason = (
        f"Expected DNS TXT record containing '{token}' was not found on "
        f"'_linkpilot-verification.{domain}' or '{domain}'."
    )
    if errors:
        reason = f"{reason} ({'; '.join(errors)})"
    return VerificationAttemptResult(verified=False, failure_reason=reason)


async def _fetch_domain_path_with_scheme_fallback(
    domain: str,
    path: str,
    *,
    resolver: Callable[[str, int], list[str]] | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    allow_private_override: bool = False,
):
    last_error: str | None = None
    for scheme in ("https", "http"):
        url = f"{scheme}://{domain}{path}"
        try:
            return await safe_http_get(
                url,
                max_bytes=1024 * 1024,
                resolver=resolver,
                transport=transport,
                allow_private_override=allow_private_override,
            )
        except SSRFError as exc:
            return exc
        except (httpx.HTTPError, OSError) as exc:
            last_error = f"{url}: {exc}"
    return last_error or "Unable to connect over HTTPS or HTTP."


async def verify_html_file(
    domain: str,
    token: str,
    *,
    resolver: Callable[[str, int], list[str]] | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    allow_private_override: bool = False,
) -> VerificationAttemptResult:
    """Verify domain ownership by fetching /<token>.html and matching the token."""
    result = await _fetch_domain_path_with_scheme_fallback(
        domain,
        f"/{token}.html",
        resolver=resolver,
        transport=transport,
        allow_private_override=allow_private_override,
    )
    if isinstance(result, SSRFError):
        return VerificationAttemptResult(verified=False, failure_reason=str(result))
    if isinstance(result, str):
        return VerificationAttemptResult(verified=False, failure_reason=result)

    if result.status_code != 200:
        return VerificationAttemptResult(
            verified=False,
            failure_reason=f"Verification file returned HTTP {result.status_code} (expected 200).",
        )

    text_body = result.body_bytes.decode("utf-8", errors="ignore")
    if token in text_body:
        return VerificationAttemptResult(verified=True)
    return VerificationAttemptResult(
        verified=False,
        failure_reason=f"Verification file at {result.final_url} did not contain expected token.",
    )


async def verify_html_meta(
    domain: str,
    token: str,
    *,
    resolver: Callable[[str, int], list[str]] | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    allow_private_override: bool = False,
) -> VerificationAttemptResult:
    """Verify domain ownership via <meta name='linkpilot-verification' content='<token>'>."""
    result = await _fetch_domain_path_with_scheme_fallback(
        domain,
        "/",
        resolver=resolver,
        transport=transport,
        allow_private_override=allow_private_override,
    )
    if isinstance(result, SSRFError):
        return VerificationAttemptResult(verified=False, failure_reason=str(result))
    if isinstance(result, str):
        return VerificationAttemptResult(verified=False, failure_reason=result)

    if result.status_code >= 400:
        return VerificationAttemptResult(
            verified=False,
            failure_reason=f"Homepage returned HTTP {result.status_code}.",
        )

    html = result.body_bytes.decode("utf-8", errors="ignore")
    soup = BeautifulSoup(html, "lxml")
    for tag in soup.find_all("meta"):
        name = (tag.get("name") or "").strip().lower()
        content = (tag.get("content") or "").strip()
        if name == "linkpilot-verification" and content == token:
            return VerificationAttemptResult(verified=True)

    return VerificationAttemptResult(
        verified=False,
        failure_reason=(
            f'Meta tag <meta name="linkpilot-verification" content="{token}"> '
            f"not found on {result.final_url}."
        ),
    )


async def run_domain_verification(
    *,
    domain: str,
    method: str,
    token: str,
    txt_lookup: Callable[[str], list[str]] | None = None,
    resolver: Callable[[str, int], list[str]] | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    allow_private_override: bool = False,
) -> VerificationAttemptResult:
    if method == "dns_txt":
        return await verify_dns_txt(domain, token, txt_lookup=txt_lookup)
    if method == "html_file":
        return await verify_html_file(
            domain,
            token,
            resolver=resolver,
            transport=transport,
            allow_private_override=allow_private_override,
        )
    if method == "html_meta":
        return await verify_html_meta(
            domain,
            token,
            resolver=resolver,
            transport=transport,
            allow_private_override=allow_private_override,
        )
    return VerificationAttemptResult(
        verified=False,
        failure_reason=f"Unsupported method '{method}'.",
    )

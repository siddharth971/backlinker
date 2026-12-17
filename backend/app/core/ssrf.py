from __future__ import annotations

import asyncio
import ipaddress
import socket
from collections.abc import Callable
from dataclasses import dataclass
from urllib.parse import urljoin, urlparse

import httpx

from app.core.config import get_settings

_CGNAT_NETWORK = ipaddress.ip_network("100.64.0.0/10")
_METADATA_HOSTNAMES = {
    "metadata.google.internal",
    "metadata",
    "instance-data",
}


class SSRFError(ValueError):
    """Raised when a URL or resolved target violates SSRF safety rules."""


@dataclass(frozen=True)
class SafeFetchResult:
    final_url: str
    status_code: int
    headers: dict[str, str]
    body_bytes: bytes
    redirect_chain: list[str]


def is_public_ip(ip_str: str) -> bool:
    """Return True only if ip_str is a globally routable public IP address."""
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError:
        return False

    if (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    ):
        return False

    if isinstance(ip, ipaddress.IPv4Address) and ip in _CGNAT_NETWORK:
        return False

    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        return is_public_ip(str(ip.ipv4_mapped))

    return True


def normalize_domain_input(raw_domain: str) -> str:
    """Normalize a user-provided domain or URL to a lowercase bare hostname."""
    cleaned = raw_domain.strip()
    if not cleaned:
        raise SSRFError("Domain cannot be empty.")

    candidate = cleaned if "://" in cleaned else f"https://{cleaned}"
    parsed = urlparse(candidate)
    if parsed.scheme not in {"http", "https"}:
        raise SSRFError("Only http and https schemes are supported.")
    if parsed.username or parsed.password:
        raise SSRFError("Credentials in URLs are not permitted.")
    hostname = (parsed.hostname or "").rstrip(".").lower()
    if not hostname or "." not in hostname:
        raise SSRFError("A valid public domain name with a TLD is required.")
    if hostname in {"localhost", "localhost.localdomain"} or hostname in _METADATA_HOSTNAMES:
        raise SSRFError(f"Host '{hostname}' is blocked.")
    if hostname.endswith((".local", ".internal", ".localhost")):
        raise SSRFError(f"Internal hostname '{hostname}' is blocked.")
    return hostname


async def resolve_and_validate_host(
    hostname: str,
    port: int,
    resolver: Callable[[str, int], list[str]] | None = None,
    *,
    allow_private_override: bool = False,
) -> list[str]:
    """Resolve DNS records for hostname and reject private/loopback/metadata IPs."""
    settings = get_settings()
    allow_private = allow_private_override or settings.ssrf_allow_private_network

    lowered = hostname.rstrip(".").lower()
    if not lowered:
        raise SSRFError("URL must contain a valid hostname.")
    if not allow_private and (
        lowered in {"localhost", "localhost.localdomain"}
        or lowered in _METADATA_HOSTNAMES
        or lowered.endswith((".local", ".internal", ".localhost"))
    ):
        raise SSRFError(f"Hostname '{lowered}' is blocked by SSRF policy.")

    # Direct IP literal check
    ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address | None = None
    try:
        ip_obj = ipaddress.ip_address(lowered)
    except ValueError:
        ip_obj = None

    if ip_obj is not None:
        if not allow_private and not is_public_ip(str(ip_obj)):
            raise SSRFError(f"Target IP '{ip_obj}' is not publicly routable.")
        return [str(ip_obj)]

    if resolver is not None:
        ips = resolver(lowered, port)
    else:
        loop = asyncio.get_running_loop()
        try:
            infos = await loop.getaddrinfo(lowered, port, type=socket.SOCK_STREAM)
        except socket.gaierror as exc:
            raise SSRFError(f"DNS resolution failed for '{lowered}': {exc}") from exc
        ips = list(dict.fromkeys(info[4][0].split("%")[0] for info in infos if info[4]))

    if not ips:
        raise SSRFError(f"No IP addresses resolved for '{lowered}'.")

    if not allow_private:
        for ip in ips:
            if not is_public_ip(ip):
                raise SSRFError(f"Resolved IP '{ip}' for host '{lowered}' is private or reserved.")

    return ips


async def validate_public_url(
    url: str,
    resolver: Callable[[str, int], list[str]] | None = None,
    *,
    allow_private_override: bool = False,
) -> tuple[str, list[str]]:
    """Validate URL syntax, scheme, port, hostname, and resolved public IP addresses."""
    parsed = urlparse(url.strip())
    if parsed.scheme not in {"http", "https"}:
        raise SSRFError("Only http and https URLs are permitted.")
    if parsed.username or parsed.password:
        raise SSRFError("URLs containing embedded credentials are not permitted.")
    if not parsed.hostname:
        raise SSRFError("URL must include a hostname.")

    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    allow_private = allow_private_override or get_settings().ssrf_allow_private_network
    if port not in {80, 443} and not allow_private:
        raise SSRFError(f"Port {port} is not permitted for outbound HTTP requests.")

    ips = await resolve_and_validate_host(
        parsed.hostname,
        port,
        resolver=resolver,
        allow_private_override=allow_private_override,
    )
    return parsed.geturl(), ips


async def safe_http_get(
    url: str,
    *,
    max_bytes: int | None = None,
    max_redirects: int = 5,
    timeout_seconds: float | None = None,
    resolver: Callable[[str, int], list[str]] | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    allow_private_override: bool = False,
) -> SafeFetchResult:
    """SSRF-safe HTTP GET that re-validates every redirect hop and caps response bytes."""
    settings = get_settings()
    byte_limit = max_bytes or settings.crawler_max_response_bytes
    timeout = timeout_seconds or settings.crawler_timeout_seconds
    current_url = url
    redirect_chain: list[str] = []

    async with httpx.AsyncClient(
        follow_redirects=False,
        timeout=httpx.Timeout(timeout),
        headers={"User-Agent": settings.crawler_user_agent},
        transport=transport,
    ) as client:
        for _ in range(max_redirects + 1):
            validated_url, _ = await validate_public_url(
                current_url,
                resolver=resolver,
                allow_private_override=allow_private_override,
            )
            async with client.stream("GET", validated_url) as response:
                if response.status_code in {301, 302, 303, 307, 308}:
                    location = response.headers.get("location")
                    if not location:
                        raise SSRFError("Redirect response missing Location header.")
                    redirect_chain.append(validated_url)
                    current_url = urljoin(validated_url, location)
                    continue

                chunks: list[bytes] = []
                total = 0
                async for chunk in response.aiter_bytes():
                    total += len(chunk)
                    if total > byte_limit:
                        raise SSRFError(
                            f"Response exceeded maximum allowed size of {byte_limit} bytes."
                        )
                    chunks.append(chunk)

                return SafeFetchResult(
                    final_url=validated_url,
                    status_code=response.status_code,
                    headers={k.lower(): v for k, v in response.headers.items()},
                    body_bytes=b"".join(chunks),
                    redirect_chain=redirect_chain,
                )

    raise SSRFError(f"Exceeded maximum redirect limit ({max_redirects}).")

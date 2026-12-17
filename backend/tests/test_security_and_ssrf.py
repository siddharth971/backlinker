from datetime import timedelta
from uuid import uuid4

import httpx
import jwt
import pytest

from app.core.security import (
    create_access_token,
    decode_access_token,
    generate_domain_verification_token,
    hash_password,
    hash_token,
    verify_password,
)
from app.core.ssrf import (
    SSRFError,
    is_public_ip,
    normalize_domain_input,
    safe_http_get,
    validate_public_url,
)


def test_password_hashing_and_verification():
    hashed = hash_password("StrongPass123!")
    assert hashed != "StrongPass123!"
    assert hashed.startswith("$argon2id$")
    assert verify_password("StrongPass123!", hashed) is True
    assert verify_password("WrongPass123!", hashed) is False


def test_jwt_access_token_roundtrip_and_tamper_rejection():
    uid = uuid4()
    token, _ = create_access_token(
        user_id=uid,
        email="user@example.com",
        is_super_admin=False,
    )
    payload = decode_access_token(token)
    assert payload["sub"] == str(uid)
    assert payload["email"] == "user@example.com"
    assert payload["type"] == "access"

    # Expired token must fail
    expired_token, _ = create_access_token(
        user_id=uid,
        email="user@example.com",
        is_super_admin=False,
        expires_delta=timedelta(seconds=-5),
    )
    with pytest.raises(jwt.ExpiredSignatureError):
        decode_access_token(expired_token)

    # Tampered signature must fail
    tampered = token[:-4] + "abcd"
    with pytest.raises(jwt.PyJWTError):
        decode_access_token(tampered)


def test_token_hashing_and_domain_verification_token():
    digest_a = hash_token("sample-opaque-token")
    digest_b = hash_token("sample-opaque-token")
    digest_c = hash_token("other-opaque-token")
    assert digest_a == digest_b
    assert digest_a != digest_c

    v_token = generate_domain_verification_token()
    assert v_token.startswith("linkpilot-verify-")
    assert len(v_token) > 24


@pytest.mark.parametrize(
    "ip_str,expected",
    [
        ("8.8.8.8", True),
        ("1.1.1.1", True),
        ("127.0.0.1", False),
        ("10.0.0.5", False),
        ("172.16.12.1", False),
        ("192.168.1.1", False),
        ("169.254.169.254", False),
        ("100.64.0.1", False),
        ("::1", False),
        ("fc00::1", False),
        ("fe80::1", False),
        ("::ffff:127.0.0.1", False),
    ],
)
def test_is_public_ip_filters_private_and_metadata_ranges(ip_str: str, expected: bool):
    assert is_public_ip(ip_str) is expected


@pytest.mark.parametrize(
    "bad_domain",
    [
        "",
        "localhost",
        "localhost.localdomain",
        "metadata.google.internal",
        "internal.local",
        "service.internal",
        "https://user:pass@example.com",
        "ftp://example.com",
        "nodot",
    ],
)
def test_normalize_domain_rejects_unsafe_inputs(bad_domain: str):
    with pytest.raises(SSRFError):
        normalize_domain_input(bad_domain)


def test_normalize_domain_extracts_clean_host():
    assert normalize_domain_input("https://Example.COM/blog?x=1") == "example.com"
    assert normalize_domain_input("sub.domain.org.") == "sub.domain.org"


async def test_validate_public_url_rejects_private_dns_and_bad_ports():
    with pytest.raises(SSRFError):
        await validate_public_url(
            "https://rebind.example.com/",
            resolver=lambda _host, _port: ["10.20.30.40"],
        )

    with pytest.raises(SSRFError):
        await validate_public_url(
            "https://example.com:8443/",
            resolver=lambda _host, _port: ["93.184.216.34"],
        )

    url, ips = await validate_public_url(
        "https://example.com/hello",
        resolver=lambda _host, _port: ["93.184.216.34"],
    )
    assert url == "https://example.com/hello"
    assert ips == ["93.184.216.34"]


async def test_safe_http_get_revalidates_redirects_and_caps_response_size():
    def fake_resolver(host: str, _port: int) -> list[str]:
        if host == "public.example.com":
            return ["93.184.216.34"]
        if host == "169.254.169.254":
            return ["169.254.169.254"]
        return ["93.184.216.34"]

    def redirect_to_metadata(request: httpx.Request) -> httpx.Response:
        if request.url.host == "public.example.com":
            return httpx.Response(
                302,
                headers={"Location": "http://169.254.169.254/latest/meta-data/"},
            )
        return httpx.Response(200, text="should-never-be-reached")

    with pytest.raises(SSRFError, match="not publicly routable"):
        await safe_http_get(
            "https://public.example.com/verify",
            resolver=fake_resolver,
            transport=httpx.MockTransport(redirect_to_metadata),
        )

    def oversized_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"x" * 2048)

    with pytest.raises(SSRFError, match="maximum allowed size"):
        await safe_http_get(
            "https://public.example.com/big",
            max_bytes=1024,
            resolver=fake_resolver,
            transport=httpx.MockTransport(oversized_handler),
        )

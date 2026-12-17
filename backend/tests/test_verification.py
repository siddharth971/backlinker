import httpx

from app.services.verification import (
    verify_dns_txt,
    verify_html_file,
    verify_html_meta,
)


def _public_resolver(_host: str, _port: int) -> list[str]:
    return ["93.184.216.34"]


async def test_verify_dns_txt_success_and_failure():
    token = "linkpilot-verify-abc123"
    ok = await verify_dns_txt(
        "example.com",
        token,
        txt_lookup=lambda host: [token] if host == "_linkpilot-verification.example.com" else [],
    )
    assert ok.verified is True

    apex_ok = await verify_dns_txt(
        "example.com",
        token,
        txt_lookup=lambda host: [token] if host == "example.com" else [],
    )
    assert apex_ok.verified is True

    missing = await verify_dns_txt(
        "example.com",
        token,
        txt_lookup=lambda _host: ["v=spf1 -all"],
    )
    assert missing.verified is False
    assert missing.failure_reason is not None


async def test_verify_html_file_success_and_failure():
    token = "linkpilot-verify-file999"

    def ok_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == f"/{token}.html":
            return httpx.Response(200, text=f"verification={token}")
        return httpx.Response(404, text="not found")

    res_ok = await verify_html_file(
        "example.com",
        token,
        resolver=_public_resolver,
        transport=httpx.MockTransport(ok_handler),
    )
    assert res_ok.verified is True

    res_fail = await verify_html_file(
        "example.com",
        "linkpilot-verify-wrong",
        resolver=_public_resolver,
        transport=httpx.MockTransport(ok_handler),
    )
    assert res_fail.verified is False
    assert "HTTP 404" in (res_fail.failure_reason or "")


async def test_verify_html_meta_tag_success_and_failure():
    token = "linkpilot-verify-meta777"

    def html_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            text=(
                "<html><head>"
                f'<meta name="linkpilot-verification" content="{token}" />'
                "</head><body>Hello</body></html>"
            ),
        )

    res_ok = await verify_html_meta(
        "example.com",
        token,
        resolver=_public_resolver,
        transport=httpx.MockTransport(html_handler),
    )
    assert res_ok.verified is True

    res_wrong = await verify_html_meta(
        "example.com",
        "linkpilot-verify-different",
        resolver=_public_resolver,
        transport=httpx.MockTransport(html_handler),
    )
    assert res_wrong.verified is False
    assert "not found" in (res_wrong.failure_reason or "")

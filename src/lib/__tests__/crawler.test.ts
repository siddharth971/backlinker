import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { crawlBacklink } from "../crawler";

function mockResponse(status: number, body = "", headers: Record<string, string> = {}) {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      ...headers,
    },
  });
}

describe("crawlBacklink", () => {
  it("detects a healthy LIVE dofollow backlink with context", async () => {
    const fakeFetch: typeof fetch = async (input) => {
      const url = input.toString();
      if (url === "https://blog.partner.test/seo-post") {
        return mockResponse(
          200,
          `<html><body><p>Check out this <a href="https://mysite.test/guide">SEO Guide</a> for more.</p></body></html>`
        );
      }
      if (url === "https://mysite.test/guide") {
        return mockResponse(200, "<html><body>Guide</body></html>");
      }
      return mockResponse(404);
    };

    const result = await crawlBacklink(
      {
        sourceUrl: "https://blog.partner.test/seo-post",
        targetUrl: "https://mysite.test/guide",
        projectDomain: "mysite.test",
        expectedAnchor: "SEO Guide",
      },
      { fetchFn: fakeFetch }
    );

    assert.equal(result.status, "LIVE");
    assert.equal(result.relType, "dofollow");
    assert.equal(result.foundAnchor, "SEO Guide");
    assert.equal(result.healthScore, 100);
    assert.equal(result.sourceHttpStatus, 200);
    assert.equal(result.targetHttpStatus, 200);
    assert.match(result.contextSnippet ?? "", /Check out this SEO Guide/);
  });

  it("detects BROKEN_TARGET when source links to a 404 target", async () => {
    const fakeFetch: typeof fetch = async (input) => {
      const url = input.toString();
      if (url === "https://news.test/article") {
        return mockResponse(
          200,
          `<html><body><a href="https://mysite.test/blog/deleted-post">Old Study</a></body></html>`
        );
      }
      return mockResponse(404);
    };

    const result = await crawlBacklink(
      {
        sourceUrl: "https://news.test/article",
        targetUrl: "https://mysite.test/blog/deleted-post",
        projectDomain: "mysite.test",
      },
      { fetchFn: fakeFetch }
    );

    assert.equal(result.status, "BROKEN_TARGET");
    assert.equal(result.targetHttpStatus, 404);
    assert.equal(result.suggestedRedirectTarget, "https://mysite.test/blog/");
    assert.ok(result.outreachDraft);
  });

  it("detects LINK_REMOVED when target link is missing from referring page", async () => {
    const fakeFetch: typeof fetch = async (input) => {
      const url = input.toString();
      if (url === "https://news.test/updated-post") {
        return mockResponse(
          200,
          `<html><body><p>Only linking to <a href="https://other.test">someone else</a>.</p></body></html>`
        );
      }
      return mockResponse(200);
    };

    const result = await crawlBacklink(
      {
        sourceUrl: "https://news.test/updated-post",
        targetUrl: "https://mysite.test/guide",
        projectDomain: "mysite.test",
      },
      { fetchFn: fakeFetch }
    );

    assert.equal(result.status, "LINK_REMOVED");
    assert.equal(result.foundAnchor, null);
    assert.match(result.outreachSubject ?? "", /news\.test/);
  });

  it("detects NOFOLLOW_ONLY from link rel or meta robots", async () => {
    const fakeFetch: typeof fetch = async (input) => {
      const url = input.toString();
      if (url === "https://forum.test/thread") {
        return mockResponse(
          200,
          `<html><body><a href="https://mysite.test/" rel="nofollow ugc">My Site</a></body></html>`
        );
      }
      return mockResponse(200);
    };

    const result = await crawlBacklink(
      {
        sourceUrl: "https://forum.test/thread",
        targetUrl: "https://mysite.test/",
        projectDomain: "mysite.test",
      },
      { fetchFn: fakeFetch }
    );

    assert.equal(result.status, "NOFOLLOW_ONLY");
    assert.equal(result.relType, "nofollow+ugc");
    assert.equal(result.healthScore, 65);
  });

  it("detects REDIRECTED target chains", async () => {
    const fakeFetch: typeof fetch = async (input) => {
      const url = input.toString();
      if (url === "https://blog.test/post") {
        return mockResponse(
          200,
          `<html><body><a href="https://mysite.test/old">Old Link</a></body></html>`
        );
      }
      if (url === "https://mysite.test/old") {
        return new Response(null, {
          status: 301,
          headers: { location: "https://mysite.test/new" },
        });
      }
      if (url === "https://mysite.test/new") {
        return mockResponse(200, "New page");
      }
      return mockResponse(404);
    };

    const result = await crawlBacklink(
      {
        sourceUrl: "https://blog.test/post",
        targetUrl: "https://mysite.test/old",
        projectDomain: "mysite.test",
      },
      { fetchFn: fakeFetch }
    );

    assert.equal(result.status, "REDIRECTED");
    assert.equal(result.finalTargetUrl, "https://mysite.test/new");
    assert.equal(result.targetHttpStatus, 301);
  });

  it("blocks private/localhost URLs for SSRF safety", async () => {
    const result = await crawlBacklink({
      sourceUrl: "http://127.0.0.1:8080/admin",
      targetUrl: "https://mysite.test/",
      projectDomain: "mysite.test",
    });

    assert.equal(result.status, "SOURCE_ERROR");
    assert.match(result.errorMessage ?? "", /Blocked private/);
  });
});

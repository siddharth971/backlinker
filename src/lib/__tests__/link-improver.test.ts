import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyzeTargetUrlForBacklinks } from "../link-improver";

describe("analyzeTargetUrlForBacklinks", () => {
  it("audits target page linkability, finds missing internal link boosters, broken outbound links, and Serper prospects", async () => {
    const fakeFetch: typeof fetch = async (input) => {
      const url = input.toString();
      if (url === "https://acme.test/services/web-dev") {
        return new Response(
          `<html>
             <head>
               <title>Custom Web Development Services</title>
             </head>
             <body>
               <main>
                 <h1>Web Development Services</h1>
                 <p>We build scalable web applications.</p>
                 <a href="https://dead-partner.test/old-page">Partner</a>
               </main>
             </body>
           </html>`,
          { status: 200, headers: { "content-type": "text/html" } }
        );
      }
      if (url === "https://dead-partner.test/old-page") {
        return new Response("Not Found", { status: 404 });
      }
      if (url === "https://acme.test/blog/web-checklist") {
        return new Response(
          `<html><body><p>Read our web development checklist.</p></body></html>`,
          { status: 200, headers: { "content-type": "text/html" } }
        );
      }
      if (url === "https://acme.test/about") {
        return new Response(
          `<html><body><a href="https://acme.test/services/web-dev">Web Dev</a></body></html>`,
          { status: 200, headers: { "content-type": "text/html" } }
        );
      }
      if (url.includes("google.serper.dev")) {
        return Response.json({
          organic: [
            {
              link: "https://webresources.example/list",
              title: "Top Web Development Resources",
              snippet: "Curated agency and dev resources.",
            },
          ],
        });
      }
      return new Response("Not found", { status: 404 });
    };

    const result = await analyzeTargetUrlForBacklinks(
      "https://acme.test/services/web-dev",
      "acme.test",
      {
        fetchFn: fakeFetch,
        serperApiKey: "test-key",
        siblingPages: [
          {
            url: "https://acme.test/blog/web-checklist",
            title: "Web Development Checklist",
            keywordsJson: JSON.stringify(["web", "development", "checklist"]),
          },
          {
            url: "https://acme.test/about",
            title: "About Acme Web Services",
            keywordsJson: JSON.stringify(["web", "services"]),
          },
        ],
      }
    );

    assert.equal(result.httpStatus, 200);
    assert.ok(result.linkabilityScore < 100);
    assert.equal(result.brokenOutbound.length, 1);
    assert.equal(result.brokenOutbound[0]?.status, 404);
    assert.ok(result.issues.some((i) => i.title.includes("Thin content")));
    assert.ok(result.issues.some((i) => i.title.includes("broken outbound")));

    const missingBooster = result.internalBoosters.find(
      (b) => b.sourceUrl === "https://acme.test/blog/web-checklist"
    );
    assert.ok(missingBooster);
    assert.equal(missingBooster.alreadyLinks, false);

    const existingBooster = result.internalBoosters.find(
      (b) => b.sourceUrl === "https://acme.test/about"
    );
    assert.ok(existingBooster);
    assert.equal(existingBooster.alreadyLinks, true);

    assert.equal(result.prospects.length, 1);
    assert.equal(result.prospects[0]?.sourceDomain, "webresources.example");
    assert.equal(result.outreachPitches.length, 3);
  });
});

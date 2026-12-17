import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { discoverPublicBacklinks } from "../backlink-discovery";
import { exploreSiteFromSitemap } from "../sitemap-crawler";
import { extractExternalUrlsFromText } from "../url-utils";

describe("exploreSiteFromSitemap", () => {
  it("reads robots.txt sitemap index, explores child sitemaps, and extracts page content details", async () => {
    const fakeFetch: typeof fetch = async (input) => {
      const url = input.toString();
      if (url === "https://acme.test/robots.txt") {
        return new Response("User-agent: *\nSitemap: https://acme.test/sitemap_index.xml", {
          status: 200,
        });
      }
      if (url === "https://acme.test/sitemap_index.xml") {
        return new Response(
          `<?xml version="1.0" encoding="UTF-8"?>
           <sitemapindex>
             <sitemap><loc>https://acme.test/post-sitemap.xml</loc></sitemap>
           </sitemapindex>`,
          { status: 200, headers: { "content-type": "application/xml" } }
        );
      }
      if (url === "https://acme.test/post-sitemap.xml") {
        return new Response(
          `<?xml version="1.0" encoding="UTF-8"?>
           <urlset>
             <url><loc>https://acme.test/</loc></url>
             <url><loc>https://acme.test/guides/seo-benchmark</loc></url>
           </urlset>`,
          { status: 200, headers: { "content-type": "application/xml" } }
        );
      }
      if (url === "https://acme.test/") {
        return new Response(
          `<html>
             <head>
               <title>Acme Home</title>
               <meta name="description" content="Acme SEO platform" />
             </head>
             <body>
               <main>
                 <h1>Welcome to Acme</h1>
                 <p>Acme builds link health monitoring tools for growing teams.</p>
                 <a href="/guides/seo-benchmark">Benchmark</a>
               </main>
             </body>
           </html>`,
          { status: 200, headers: { "content-type": "text/html" } }
        );
      }
      if (url === "https://acme.test/guides/seo-benchmark") {
        return new Response(
          `<html>
             <head>
               <title>2026 SEO Benchmark Study</title>
               <meta name="description" content="Original link decay research." />
             </head>
             <body>
               <main>
                 <h1>2026 SEO Benchmark Study</h1>
                 <h2>Link Decay Findings</h2>
                 <p>Our research analyzed one million backlinks across SaaS domains.</p>
                 <a href="https://external.org/source">Citation</a>
               </main>
             </body>
           </html>`,
          { status: 200, headers: { "content-type": "text/html" } }
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const result = await exploreSiteFromSitemap("acme.test", {
      fetchFn: fakeFetch,
      maxPages: 10,
    });

    assert.equal(result.sitemapUrl, "https://acme.test/sitemap_index.xml");
    assert.equal(result.pages.length, 2);

    const study = result.pages.find((p) =>
      p.url.endsWith("/guides/seo-benchmark")
    );
    assert.ok(study);
    assert.equal(study.title, "2026 SEO Benchmark Study");
    assert.equal(study.h1, "2026 SEO Benchmark Study");
    assert.deepEqual(study.headings, ["Link Decay Findings"]);
    assert.equal(study.externalLinksCount, 1);
    assert.ok(study.wordCount >= 10);
    assert.match(study.linkableAngle, /Original data\/research asset/);
  });

  it("falls back to homepage crawl when no XML sitemap exists", async () => {
    const fakeFetch: typeof fetch = async (input) => {
      const url = input.toString();
      if (url === "https://nositemap.test/") {
        return new Response(
          `<html><head><title>No Sitemap Home</title></head><body><h1>Hello</h1><a href="/pricing">Pricing</a></body></html>`,
          { status: 200, headers: { "content-type": "text/html" } }
        );
      }
      if (url === "https://nositemap.test/pricing") {
        return new Response(
          `<html><head><title>Pricing</title></head><body><h1>Pricing Plans</h1></body></html>`,
          { status: 200, headers: { "content-type": "text/html" } }
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const result = await exploreSiteFromSitemap("nositemap.test", {
      fetchFn: fakeFetch,
      maxPages: 10,
    });

    assert.equal(result.sitemapUrl, null);
    assert.equal(result.pages.length, 2);
    assert.equal(result.pages[0]?.sitemapSource, "homepage-crawl");
  });
});

describe("discoverPublicBacklinks", () => {
  it("collects and deduplicates backlinks from Wikipedia, HN, StackOverflow, and Reddit", async () => {
    const fakeFetch: typeof fetch = async (input) => {
      const url = input.toString();
      if (url.includes("en.wikipedia.org")) {
        return Response.json({
          query: {
            exturlusage: [
              { title: "Search engine optimization", url: "https://acme.test/guides/seo-benchmark" },
            ],
          },
        });
      }
      if (url.includes("hn.algolia.com")) {
        return Response.json({
          hits: [
            {
              objectID: "12345",
              title: "Show HN: Acme Benchmark",
              url: "https://acme.test/guides/seo-benchmark",
            },
          ],
        });
      }
      if (url.includes("api.stackexchange.com")) {
        return Response.json({
          items: [
            {
              question_id: 999,
              title: "How to track broken links",
              excerpt: "Try checking https://acme.test/guides/seo-benchmark for stats",
            },
          ],
        });
      }
      if (url.includes("reddit.com")) {
        return Response.json({
          data: {
            children: [
              {
                data: {
                  permalink: "/r/SEO/comments/abc/acme_study/",
                  url: "https://acme.test/",
                  title: "Acme study thread",
                },
              },
            ],
          },
        });
      }
      if (url.includes("api.github.com")) {
        return Response.json({
          items: [
            {
              html_url: "https://github.com/org/awesome-seo",
              full_name: "org/awesome-seo",
              homepage: "https://acme.test/",
            },
          ],
        });
      }
      if (url.includes("google.serper.dev")) {
        return Response.json({
          organic: [
            {
              link: "https://clutch.co/profile/acme",
              title: "Acme Reviews on Clutch",
              snippet: "Check acme.test/guides/seo-benchmark for details",
            },
            {
              link: "https://www.google.com/goto?url=abc",
              title: "Google redirect",
              snippet: "acme.test",
            },
            {
              link: "https://unrelated-typo.com/",
              title: "Unrelated site",
              snippet: "Nothing matching here",
            },
          ],
        });
      }
      if (url.includes("api.dataforseo.com")) {
        return Response.json({
          tasks: [
            {
              result: [
                {
                  items: [
                    {
                      url_from: "https://goodfirms.co/company/acme",
                      url_to: "https://acme.test/",
                      anchor: "Acme",
                      domain_from_rank: 750,
                    },
                  ],
                },
              ],
            },
          ],
        });
      }
      if (url.includes("www.googleapis.com/customsearch/v1")) {
        return Response.json({
          items: [
            {
              link: "https://designrush.com/agency/profile/acme",
              title: "Acme on DesignRush",
              snippet: "Leading agency acme.test",
            },
          ],
        });
      }
      return new Response("Not found", { status: 404 });
    };

    const report = await discoverPublicBacklinks("acme.test", {
      fetchFn: fakeFetch,
      knownPageUrls: ["https://acme.test/", "https://acme.test/guides/seo-benchmark"],
      credentials: {
        serperApiKey: "test-serper",
        dataforseoLogin: "u",
        dataforseoPassword: "p",
        googleCseApiKey: "test-gkey",
        googleCseCx: "test-cx",
      },
    });

    assert.equal(report.backlinks.length, 8);
    assert.equal(report.sourceStats.every((s) => s.ok && s.count === 1), true);
    const soLink = report.backlinks.find((b) => b.sourceDomain === "stackoverflow.com");
    assert.equal(soLink?.targetUrl, "https://acme.test/guides/seo-benchmark");
    const dfsLink = report.backlinks.find((b) => b.sourceDomain === "goodfirms.co");
    assert.equal(dfsLink?.domainRating, 75);
    const cseLink = report.backlinks.find((b) => b.sourceDomain === "designrush.com");
    assert.equal(cseLink?.discoverySource, "Google Custom Search");
  });
});

describe("extractExternalUrlsFromText", () => {
  it("extracts unique external referring URLs while ignoring Google and own domain", () => {
    const mixed = `
      https://www.google.com/search?q=eleorex.com
      https://eleorex.com/about-us
      Check out https://clutch.co/profile/eleorex-technologies, and also
      https://www.goodfirms.co/company/eleorex-technologies.
      https://clutch.co/profile/eleorex-technologies
    `;
    const urls = extractExternalUrlsFromText(mixed, "eleorex.com");
    assert.deepEqual(urls, [
      "https://clutch.co/profile/eleorex-technologies",
      "https://www.goodfirms.co/company/eleorex-technologies",
    ]);
  });
});

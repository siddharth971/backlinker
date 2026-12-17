import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseBacklinksInput } from "../csv-parser";

describe("parseBacklinksInput", () => {
  it("parses Ahrefs-style CSV headers", () => {
    const csv = `Referring Page URL,Target URL,Anchor Text,Domain Rating
https://example.org/post,https://mysite.com/guide,seo guide,88
https://another.org/blog,https://mysite.com/,mysite,54`;

    const res = parseBacklinksInput(csv, "mysite.com");
    assert.equal(res.skipped, 0);
    assert.equal(res.items.length, 2);
    assert.equal(res.items[0]?.sourceDomain, "example.org");
    assert.equal(res.items[0]?.expectedAnchor, "seo guide");
    assert.equal(res.items[0]?.domainRating, 88);
  });

  it("parses raw line-by-line URLs and defaults target to project domain", () => {
    const raw = `https://blog-a.com/article\nblog-b.com/review, https://mysite.com/pricing, pricing`;
    const res = parseBacklinksInput(raw, "mysite.com");
    assert.equal(res.skipped, 0);
    assert.equal(res.items.length, 2);
    assert.equal(res.items[0]?.targetUrl, "https://mysite.com/");
    assert.equal(res.items[1]?.sourceUrl, "https://blog-b.com/review");
    assert.equal(res.items[1]?.expectedAnchor, "pricing");
  });
});

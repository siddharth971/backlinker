import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import {
  analyzeAnchorDiversity,
  runBacklinkImprovementEngine,
} from "../improvement-engine";
import { prisma } from "../prisma";

describe("analyzeAnchorDiversity", () => {
  it("flags over-optimized commercial descriptive anchor ratios", () => {
    const summary = analyzeAnchorDiversity(
      [
        { foundAnchor: "cheap web design", expectedAnchor: null },
        { foundAnchor: "best seo agency", expectedAnchor: null },
        { foundAnchor: "custom web development", expectedAnchor: null },
        { foundAnchor: "hire web developers", expectedAnchor: null },
        { foundAnchor: "acme.test", expectedAnchor: null },
      ],
      "acme.test"
    );

    assert.equal(summary.totalWithAnchor, 5);
    assert.equal(summary.descriptiveCount, 4);
    assert.equal(summary.nakedUrlCount, 1);
    assert.equal(summary.diversityScore, 70);
    assert.ok(summary.warning);
  });
});

describe("runBacklinkImprovementEngine", () => {
  let projectId: string | null = null;

  after(async () => {
    if (projectId) {
      await prisma.project.delete({ where: { id: projectId } }).catch(() => {});
    }
  });

  it("generates prioritized tasks across broken targets, internal links, broken outbound links, thin content, and mentions", async () => {
    const project = await prisma.project.create({
      data: {
        name: "Engine Test",
        domain: "engine.test",
      },
    });
    projectId = project.id;

    await prisma.backlink.create({
      data: {
        projectId,
        sourceUrl: "https://partner.test/post",
        targetUrl: "https://engine.test/old-study",
        sourceDomain: "partner.test",
        status: "BROKEN_TARGET",
        targetHttpStatus: 404,
        suggestedRedirectTarget: "https://engine.test/",
      },
    });

    await prisma.sitePage.createMany({
      data: [
        {
          projectId,
          url: "https://engine.test/guide",
          title: "SEO Guide",
          h1: "SEO Guide",
          keywordsJson: JSON.stringify(["seo", "guide", "links"]),
          wordCount: 1200,
        },
        {
          projectId,
          url: "https://engine.test/checklist",
          title: "SEO Checklist",
          h1: "SEO Checklist",
          keywordsJson: JSON.stringify(["seo", "checklist", "links"]),
          wordCount: 250,
        },
      ],
    });

    const fakeFetch: typeof fetch = async (input) => {
      const url = input.toString();
      if (url === "https://engine.test/guide") {
        return new Response(
          `<html><body><p>Guide text.</p><a href="https://dead-ext.test/404">Dead Ext</a></body></html>`,
          { status: 200, headers: { "content-type": "text/html" } }
        );
      }
      if (url === "https://engine.test/checklist") {
        return new Response(
          `<html><body><p>Checklist text without link to guide.</p></body></html>`,
          { status: 200, headers: { "content-type": "text/html" } }
        );
      }
      if (url === "https://dead-ext.test/404") {
        return new Response("Not Found", { status: 404 });
      }
      if (url.includes("google.serper.dev")) {
        return Response.json({
          organic: [
            {
              link: "https://blog-mention.test/article",
              title: "Engine Review",
              snippet: "Mentioned engine here.",
            },
          ],
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    const res = await runBacklinkImprovementEngine(projectId, {
      fetchFn: fakeFetch,
      serperApiKey: "test-serper",
    });

    assert.ok(res.tasksCount >= 5);
    assert.equal(res.pipelineSummary.stages.brokenOutboundLinks, 1);
    assert.ok(res.pipelineSummary.stages.missingInternalLinks >= 1);
    assert.ok(res.pipelineSummary.stages.prospectsFound >= 1);

    const tasks = await prisma.improvementTask.findMany({
      where: { projectId },
    });
    const categories = new Set(tasks.map((t) => t.category));
    assert.ok(categories.has("FIX_BROKEN_TARGET_301"));
    assert.ok(categories.has("ADD_INTERNAL_LINK"));
    assert.ok(categories.has("FIX_BROKEN_OUTBOUND"));
    assert.ok(categories.has("UPGRADE_LINKABLE_ASSET"));
    assert.ok(categories.has("PITCH_UNLINKED_MENTION"));
  });
});

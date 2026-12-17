import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { runAutonomousPipeline } from "../autopilot";
import { prisma } from "../prisma";

describe("runAutonomousPipeline", () => {
  let createdProjectId: string | null = null;

  after(async () => {
    if (createdProjectId) {
      await prisma.project.delete({ where: { id: createdProjectId } }).catch(() => {});
    }
  });

  it("executes all 4 autonomous stages end-to-end and logs progress", async () => {
    const project = await prisma.project.create({
      data: {
        name: "Autopilot Test Site",
        domain: "autotest.example",
        autopilotEnabled: true,
        autopilotIntervalMinutes: 60,
      },
    });
    createdProjectId = project.id;

    const fakeFetch: typeof fetch = async (input) => {
      const url = input.toString();
      if (url === "https://autotest.example/robots.txt") {
        return new Response("Sitemap: https://autotest.example/sitemap.xml", { status: 200 });
      }
      if (url === "https://autotest.example/sitemap.xml") {
        return new Response(
          `<urlset><url><loc>https://autotest.example/guide</loc></url></urlset>`,
          { status: 200, headers: { "content-type": "application/xml" } }
        );
      }
      if (url === "https://autotest.example/guide") {
        return new Response(
          `<html><head><title>Autotest Guide</title></head><body><h1>SEO Guide</h1><p>Comprehensive link reclamation playbook.</p></body></html>`,
          { status: 200, headers: { "content-type": "text/html" } }
        );
      }
      if (url.includes("en.wikipedia.org/w/api.php")) {
        return Response.json({
          query: {
            exturlusage: [
              { title: "Link building", url: "https://autotest.example/guide" },
            ],
          },
        });
      }
      if (url.includes("hn.algolia.com")) {
        return Response.json({ hits: [] });
      }
      if (url.includes("api.stackexchange.com")) {
        return Response.json({ items: [] });
      }
      if (url.includes("reddit.com")) {
        return Response.json({ data: { children: [] } });
      }
      if (url === "https://en.wikipedia.org/wiki/Link_building") {
        return new Response(
          `<html><body><p>Read <a href="https://autotest.example/guide">this guide</a>.</p></body></html>`,
          { status: 200, headers: { "content-type": "text/html" } }
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const result = await runAutonomousPipeline(project.id, {
      maxPages: 5,
      auditLimit: 10,
      sitemapOptions: { fetchFn: fakeFetch, allowPrivateUrls: true },
      discoveryOptions: { fetchFn: fakeFetch },
      crawlOptions: { fetchFn: fakeFetch, allowPrivateUrls: true },
      engineOptions: { fetchFn: fakeFetch, allowPrivateUrls: true, serperApiKey: null },
    });

    assert.equal(result.skipped, false);
    if (!result.skipped) {
      assert.equal(result.pagesExplored, 1);
      assert.equal(result.backlinksFound, 1);
      assert.equal(result.newBacklinks, 1);
      assert.equal(result.auditRun.liveCount, 1);
      assert.ok(result.engineResult.tasksCount >= 1);
    }

    const refreshed = await prisma.project.findUnique({
      where: { id: project.id },
      include: {
        sitePages: true,
        backlinks: true,
        autopilotLogs: true,
        improvementTasks: true,
      },
    });

    assert.ok(refreshed);
    assert.equal(refreshed.autopilotStatus, "IDLE");
    assert.ok(refreshed.nextRunAt);
    assert.equal(refreshed.sitePages.length, 1);
    assert.equal(refreshed.sitePages[0]?.title, "Autotest Guide");
    assert.equal(refreshed.backlinks.length, 1);
    assert.equal(refreshed.backlinks[0]?.status, "LIVE");
    assert.equal(refreshed.autopilotLogs.length, 5);
    assert.ok(refreshed.improvementTasks.length >= 1);
  });
});

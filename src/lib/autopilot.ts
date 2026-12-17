import { runProjectAudit } from "./audit-runner";
import { discoverPublicBacklinks, type DiscoveryOptions } from "./backlink-discovery";
import type { CrawlOptions } from "./crawler";
import {
  runBacklinkImprovementEngine,
  type ImprovementEngineOptions,
} from "./improvement-engine";
import { prisma } from "./prisma";
import {
  discoverSitemapPages,
  extractPageContentDetails,
  type SitemapCrawlerOptions,
} from "./sitemap-crawler";

export type AutopilotStage =
  | "IDLE"
  | "DISCOVERING_SITEMAP"
  | "ANALYZING_PAGES"
  | "COLLECTING_BACKLINKS"
  | "AUDITING_BACKLINKS"
  | "BUILDING_IMPROVEMENTS"
  | "ERROR";

const globalAutopilot = globalThis as unknown as {
  activeAutopilotProjects?: Set<string>;
  autopilotTimerStarted?: boolean;
};

function getActiveSet(): Set<string> {
  if (!globalAutopilot.activeAutopilotProjects) {
    globalAutopilot.activeAutopilotProjects = new Set<string>();
  }
  return globalAutopilot.activeAutopilotProjects;
}

export function isProjectAutopilotActive(projectId: string): boolean {
  return getActiveSet().has(projectId);
}

async function logAutopilot(projectId: string, stage: string, message: string) {
  await prisma.autopilotLog.create({
    data: { projectId, stage, message },
  });
}

async function updateStage(
  projectId: string,
  stage: AutopilotStage,
  message: string
) {
  await prisma.project.update({
    where: { id: projectId },
    data: {
      autopilotStatus: stage,
      autopilotMessage: message,
    },
  });
}

export interface PipelineOptions {
  maxPages?: number;
  auditLimit?: number;
  sitemapOptions?: SitemapCrawlerOptions;
  discoveryOptions?: DiscoveryOptions;
  crawlOptions?: CrawlOptions;
  engineOptions?: ImprovementEngineOptions;
}

export async function runAutonomousPipeline(
  projectId: string,
  options: PipelineOptions = {}
) {
  const active = getActiveSet();
  if (active.has(projectId)) {
    return { skipped: true, reason: "already_running" as const };
  }

  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new Error("Project not found");
  }

  active.add(projectId);
  const maxPages = options.maxPages ?? 20;
  const auditLimit = options.auditLimit ?? 30;

  try {
    // Stage 1: Sitemap discovery
    await updateStage(
      projectId,
      "DISCOVERING_SITEMAP",
      `Finding sitemap & internal URLs for ${project.domain}...`
    );
    const { sitemapUrl, entries } = await discoverSitemapPages(project.domain, {
      maxPages,
      ...options.sitemapOptions,
    });
    await logAutopilot(
      projectId,
      "DISCOVERING_SITEMAP",
      sitemapUrl
        ? `Found sitemap (${sitemapUrl}) with ${entries.length} page URL(s).`
        : `No XML sitemap found; discovered ${entries.length} page URL(s) via homepage crawl.`
    );

    // Stage 2: Retrieve content & generate SEO details for each page
    await updateStage(
      projectId,
      "ANALYZING_PAGES",
      `Extracting content & SEO details across ${entries.length} pages...`
    );
    const now = new Date();
    const concurrency = 4;
    let cursor = 0;
    const analyzedUrls: string[] = [];

    async function pageWorker() {
      while (cursor < entries.length) {
        const idx = cursor++;
        const entry = entries[idx];
        if (!entry) continue;

        const detail = await extractPageContentDetails(
          entry,
          project!.domain,
          options.sitemapOptions
        );
        analyzedUrls.push(detail.url);

        await prisma.sitePage.upsert({
          where: {
            projectId_url: { projectId, url: detail.url },
          },
          update: {
            sitemapSource: detail.sitemapSource,
            httpStatus: detail.httpStatus,
            title: detail.title,
            metaDescription: detail.metaDescription,
            h1: detail.h1,
            headingsJson: JSON.stringify(detail.headings),
            keywordsJson: JSON.stringify(detail.keywords),
            contentSummary: detail.contentSummary,
            wordCount: detail.wordCount,
            internalLinksCount: detail.internalLinksCount,
            externalLinksCount: detail.externalLinksCount,
            linkableAngle: detail.linkableAngle,
            lastCrawledAt: now,
          },
          create: {
            projectId,
            url: detail.url,
            sitemapSource: detail.sitemapSource,
            httpStatus: detail.httpStatus,
            title: detail.title,
            metaDescription: detail.metaDescription,
            h1: detail.h1,
            headingsJson: JSON.stringify(detail.headings),
            keywordsJson: JSON.stringify(detail.keywords),
            contentSummary: detail.contentSummary,
            wordCount: detail.wordCount,
            internalLinksCount: detail.internalLinksCount,
            externalLinksCount: detail.externalLinksCount,
            linkableAngle: detail.linkableAngle,
            lastCrawledAt: now,
          },
        });
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(concurrency, Math.max(1, entries.length)) }, () =>
        pageWorker()
      )
    );

    await prisma.project.update({
      where: { id: projectId },
      data: { sitemapUrl, lastDiscoveredAt: now },
    });

    await logAutopilot(
      projectId,
      "ANALYZING_PAGES",
      `Analyzed content, headings, keywords, and linkability for ${analyzedUrls.length} page(s).`
    );

    // Stage 3: Collect public backlinks
    await updateStage(
      projectId,
      "COLLECTING_BACKLINKS",
      `Collecting backlinks from public & configured discovery sources...`
    );
    const appSettings = await prisma.appSetting.findUnique({
      where: { id: "default" },
    });
    const discovery = await discoverPublicBacklinks(project.domain, {
      knownPageUrls: analyzedUrls,
      credentials: {
        serperApiKey: appSettings?.serperApiKey,
        dataforseoLogin: appSettings?.dataforseoLogin,
        dataforseoPassword: appSettings?.dataforseoPassword,
        googleCseApiKey: appSettings?.googleCseApiKey,
        googleCseCx: appSettings?.googleCseCx,
      },
      ...options.discoveryOptions,
    });

    let newBacklinks = 0;
    for (const item of discovery.backlinks) {
      const existing = await prisma.backlink.findUnique({
        where: {
          projectId_sourceUrl_targetUrl: {
            projectId,
            sourceUrl: item.sourceUrl,
            targetUrl: item.targetUrl,
          },
        },
      });
      if (!existing) {
        await prisma.backlink.create({
          data: {
            projectId,
            sourceUrl: item.sourceUrl,
            targetUrl: item.targetUrl,
            sourceDomain: item.sourceDomain,
            expectedAnchor: item.expectedAnchor,
            domainRating: item.domainRating,
            notes: `Auto-discovered via ${item.discoverySource}`,
            status: "PENDING",
          },
        });
        newBacklinks++;
      }
    }

    const sourceSummary = discovery.sourceStats
      .map((s) => `${s.source}: ${s.count}`)
      .join(", ");
    await logAutopilot(
      projectId,
      "COLLECTING_BACKLINKS",
      `Found ${discovery.backlinks.length} backlinks (${newBacklinks} newly added). [${sourceSummary}]`
    );

    // Stage 4: Live audit backlinks & generate fixes/outreach
    const totalTracked = await prisma.backlink.count({ where: { projectId } });
    await updateStage(
      projectId,
      "AUDITING_BACKLINKS",
      `Auditing ${Math.min(totalTracked, auditLimit)} backlinks & generating 301/outreach fixes...`
    );

    const auditRun = await runProjectAudit(projectId, {
      onlyPending: false,
      limit: auditLimit,
      crawlOptions: options.crawlOptions,
    });

    await logAutopilot(
      projectId,
      "AUDITING_BACKLINKS",
      `Completed live audit: ${auditRun.checkedCount} checked (${auditRun.liveCount} live, ${auditRun.issueCount} issues needing action).`
    );

    // Stage 5: Run Backlink Improvement Engine (internal links, outbound 404s, anchor health, action tasks)
    await updateStage(
      projectId,
      "BUILDING_IMPROVEMENTS",
      `Running Improvement Engine (internal links, outbound hygiene, anchors & outreach tasks)...`
    );

    const engineResult = await runBacklinkImprovementEngine(
      projectId,
      options.engineOptions
    );

    const completedAt = new Date();
    const nextRunAt = new Date(
      completedAt.getTime() + project.autopilotIntervalMinutes * 60_000
    );

    await prisma.project.update({
      where: { id: projectId },
      data: {
        autopilotStatus: "IDLE",
        autopilotMessage: `Autopilot finished: ${analyzedUrls.length} pages, ${auditRun.checkedCount} links audited, ${engineResult.tasksCount} improvement tasks generated.`,
        nextRunAt,
      },
    });

    await logAutopilot(
      projectId,
      "BUILDING_IMPROVEMENTS",
      `Generated ${engineResult.tasksCount} prioritized improvement task(s) (Anchor Diversity: ${engineResult.anchorHealth.diversityScore}/100).`
    );

    return {
      skipped: false as const,
      pagesExplored: analyzedUrls.length,
      backlinksFound: discovery.backlinks.length,
      newBacklinks,
      auditRun,
      engineResult,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Autopilot pipeline failed";
    const nextRunAt = new Date(Date.now() + 30 * 60_000);
    await prisma.project
      .update({
        where: { id: projectId },
        data: {
          autopilotStatus: "ERROR",
          autopilotMessage: message,
          nextRunAt,
        },
      })
      .catch(() => {});
    await logAutopilot(projectId, "ERROR", message).catch(() => {});
    throw err;
  } finally {
    active.delete(projectId);
  }
}

export function enqueueAutonomousPipeline(
  projectId: string,
  options: PipelineOptions = {}
): boolean {
  if (isProjectAutopilotActive(projectId)) {
    return false;
  }
  void runAutonomousPipeline(projectId, options).catch((err) => {
    console.error(`[Autopilot] Pipeline error for ${projectId}:`, err);
  });
  return true;
}

export async function tickAutopilotScheduler() {
  const now = new Date();
  const dueProjects = await prisma.project.findMany({
    where: {
      autopilotEnabled: true,
      autopilotStatus: { in: ["IDLE", "ERROR"] },
      OR: [{ nextRunAt: null }, { nextRunAt: { lte: now } }],
    },
    take: 3,
    orderBy: { nextRunAt: "asc" },
  });

  for (const project of dueProjects) {
    enqueueAutonomousPipeline(project.id);
  }
}

export async function ensureAutopilotSchedulerStarted() {
  if (globalAutopilot.autopilotTimerStarted) return;
  globalAutopilot.autopilotTimerStarted = true;

  // Recover any projects left mid-run if the server restarted
  await prisma.project
    .updateMany({
      where: {
        autopilotStatus: {
          in: [
            "DISCOVERING_SITEMAP",
            "ANALYZING_PAGES",
            "COLLECTING_BACKLINKS",
            "AUDITING_BACKLINKS",
            "BUILDING_IMPROVEMENTS",
          ],
        },
      },
      data: {
        autopilotStatus: "IDLE",
        autopilotMessage: "Resumed after server restart.",
      },
    })
    .catch(() => {});

  const timer = setInterval(() => {
    void tickAutopilotScheduler().catch((err) => {
      console.error("[Autopilot] Scheduler tick error:", err);
    });
  }, 60_000);

  if (typeof timer.unref === "function") {
    timer.unref();
  }
}

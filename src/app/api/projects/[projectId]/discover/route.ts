import { NextResponse } from "next/server";
import { runProjectAudit } from "@/lib/audit-runner";
import { discoverPublicBacklinks } from "@/lib/backlink-discovery";
import { prisma } from "@/lib/prisma";
import { exploreSiteFromSitemap } from "@/lib/sitemap-crawler";

export async function POST(
  request: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await context.params;
  const project = await prisma.project.findUnique({ where: { id: projectId } });

  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  let maxPages = 20;
  let runAudit = true;

  try {
    const body = (await request.json()) as {
      maxPages?: number;
      runAudit?: boolean;
    };
    if (typeof body.maxPages === "number" && body.maxPages > 0) {
      maxPages = Math.min(50, Math.floor(body.maxPages));
    }
    if (typeof body.runAudit === "boolean") {
      runAudit = body.runAudit;
    }
  } catch {
    // Empty body uses defaults
  }

  // Step 1 & 2: Find sitemap, explore pages, retrieve content & SEO details
  const siteExploration = await exploreSiteFromSitemap(project.domain, {
    maxPages,
  });

  const now = new Date();
  for (const page of siteExploration.pages) {
    await prisma.sitePage.upsert({
      where: {
        projectId_url: {
          projectId: project.id,
          url: page.url,
        },
      },
      update: {
        sitemapSource: page.sitemapSource,
        httpStatus: page.httpStatus,
        title: page.title,
        metaDescription: page.metaDescription,
        h1: page.h1,
        headingsJson: JSON.stringify(page.headings),
        keywordsJson: JSON.stringify(page.keywords),
        contentSummary: page.contentSummary,
        wordCount: page.wordCount,
        internalLinksCount: page.internalLinksCount,
        externalLinksCount: page.externalLinksCount,
        linkableAngle: page.linkableAngle,
        lastCrawledAt: now,
      },
      create: {
        projectId: project.id,
        url: page.url,
        sitemapSource: page.sitemapSource,
        httpStatus: page.httpStatus,
        title: page.title,
        metaDescription: page.metaDescription,
        h1: page.h1,
        headingsJson: JSON.stringify(page.headings),
        keywordsJson: JSON.stringify(page.keywords),
        contentSummary: page.contentSummary,
        wordCount: page.wordCount,
        internalLinksCount: page.internalLinksCount,
        externalLinksCount: page.externalLinksCount,
        linkableAngle: page.linkableAngle,
        lastCrawledAt: now,
      },
    });
  }

  await prisma.project.update({
    where: { id: project.id },
    data: {
      sitemapUrl: siteExploration.sitemapUrl,
      lastDiscoveredAt: now,
    },
  });

  // Step 3: Collect backlinks from public discovery sources using discovered page URLs
  const knownPageUrls = siteExploration.pages.map((p) => p.url);
  const appSettings = await prisma.appSetting.findUnique({
    where: { id: "default" },
  });
  const discovery = await discoverPublicBacklinks(project.domain, {
    knownPageUrls,
    credentials: {
      serperApiKey: appSettings?.serperApiKey,
      dataforseoLogin: appSettings?.dataforseoLogin,
      dataforseoPassword: appSettings?.dataforseoPassword,
      googleCseApiKey: appSettings?.googleCseApiKey,
      googleCseCx: appSettings?.googleCseCx,
    },
  });

  let newBacklinksImported = 0;
  for (const item of discovery.backlinks) {
    const existing = await prisma.backlink.findUnique({
      where: {
        projectId_sourceUrl_targetUrl: {
          projectId: project.id,
          sourceUrl: item.sourceUrl,
          targetUrl: item.targetUrl,
        },
      },
    });

    if (!existing) {
      await prisma.backlink.create({
        data: {
          projectId: project.id,
          sourceUrl: item.sourceUrl,
          targetUrl: item.targetUrl,
          sourceDomain: item.sourceDomain,
          expectedAnchor: item.expectedAnchor,
          notes: `Auto-discovered via ${item.discoverySource}`,
          status: "PENDING",
        },
      });
      newBacklinksImported++;
    }
  }

  // Step 4: Audit newly discovered pending backlinks live
  let auditRun = null;
  if (runAudit && newBacklinksImported > 0) {
    auditRun = await runProjectAudit(project.id, {
      onlyPending: true,
      limit: 25,
    });
  }

  return NextResponse.json({
    sitemapUrl: siteExploration.sitemapUrl,
    pagesExplored: siteExploration.pages.length,
    backlinksFound: discovery.backlinks.length,
    newBacklinksImported,
    sourceStats: discovery.sourceStats,
    auditRun,
  });
}

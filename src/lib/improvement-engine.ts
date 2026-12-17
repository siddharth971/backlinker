import * as cheerio from "cheerio";
import { buildOutreachTemplates } from "./outreach";
import { prisma } from "./prisma";
import {
  extractDomain,
  isSafePublicUrl,
  normalizeComparableUrl,
} from "./url-utils";

export interface AnchorHealthSummary {
  totalWithAnchor: number;
  brandedCount: number;
  nakedUrlCount: number;
  genericCount: number;
  descriptiveCount: number;
  diversityScore: number;
  warning: string | null;
}

export interface PipelineSummary {
  lastRunAt: string;
  stages: {
    pagesAnalyzed: number;
    backlinksAudited: number;
    internalLinksChecked: number;
    missingInternalLinks: number;
    brokenOutboundLinks: number;
    prospectsFound: number;
    tasksGenerated: number;
  };
}

export interface ImprovementEngineOptions {
  fetchFn?: typeof fetch;
  allowPrivateUrls?: boolean;
  timeoutMs?: number;
  serperApiKey?: string | null;
}

interface CandidateTask {
  taskKey: string;
  category: string;
  priority: "HIGH" | "MEDIUM" | "LOW";
  impactScore: number;
  title: string;
  description: string;
  targetUrl: string | null;
  sourceUrl: string | null;
  actionLabel: string | null;
  actionPayload: string | null;
}

const BOT_UA =
  "Mozilla/5.0 (compatible; BacklinkerEngineBot/1.0; +https://backlinker.local)";

const GENERIC_ANCHORS = new Set([
  "click here",
  "here",
  "website",
  "site",
  "link",
  "read more",
  "learn more",
  "source",
  "visit",
  "this page",
  "this article",
  "more info",
]);

function parseJsonArray(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

async function safeFetch(
  url: string,
  opts: { fetchFn: typeof fetch; allowPrivateUrls: boolean; timeoutMs: number }
): Promise<Response | null> {
  if (!opts.allowPrivateUrls && !isSafePublicUrl(url)) return null;
  try {
    return await opts.fetchFn(url, {
      method: "GET",
      redirect: "follow",
      headers: { "User-Agent": BOT_UA },
      signal: AbortSignal.timeout(opts.timeoutMs),
    });
  } catch {
    return null;
  }
}

export function analyzeAnchorDiversity(
  backlinks: Array<{
    foundAnchor: string | null;
    expectedAnchor: string | null;
  }>,
  domain: string
): AnchorHealthSummary {
  const brandSlug = domain.split(".")[0]?.toLowerCase() ?? domain.toLowerCase();
  let brandedCount = 0;
  let nakedUrlCount = 0;
  let genericCount = 0;
  let descriptiveCount = 0;

  for (const b of backlinks) {
    const raw = (b.foundAnchor || b.expectedAnchor || "").trim();
    if (!raw || raw === "[Empty Anchor]") continue;
    const lower = raw.toLowerCase();

    if (/^https?:\/\//.test(lower) || lower === domain.toLowerCase()) {
      nakedUrlCount++;
    } else if (GENERIC_ANCHORS.has(lower)) {
      genericCount++;
    } else if (lower.includes(brandSlug) || lower.includes(domain.toLowerCase())) {
      brandedCount++;
    } else {
      descriptiveCount++;
    }
  }

  const totalWithAnchor =
    brandedCount + nakedUrlCount + genericCount + descriptiveCount;

  if (totalWithAnchor === 0) {
    return {
      totalWithAnchor: 0,
      brandedCount: 0,
      nakedUrlCount: 0,
      genericCount: 0,
      descriptiveCount: 0,
      diversityScore: 100,
      warning: null,
    };
  }

  const descriptiveRatio = descriptiveCount / totalWithAnchor;
  const brandedRatio = (brandedCount + nakedUrlCount) / totalWithAnchor;

  let diversityScore = 100;
  let warning: string | null = null;

  if (totalWithAnchor >= 4 && descriptiveRatio > 0.55) {
    diversityScore -= 30;
    warning = `High commercial/descriptive anchor ratio (${Math.round(
      descriptiveRatio * 100
    )}%). Mix in more branded & natural URL anchors to avoid over-optimization signals.`;
  } else if (totalWithAnchor >= 4 && brandedRatio < 0.25) {
    diversityScore -= 15;
    warning =
      "Low branded anchor share (<25%). Focus upcoming outreach on brand-name citations.";
  }

  return {
    totalWithAnchor,
    brandedCount,
    nakedUrlCount,
    genericCount,
    descriptiveCount,
    diversityScore: Math.max(0, diversityScore),
    warning,
  };
}

export async function runBacklinkImprovementEngine(
  projectId: string,
  options: ImprovementEngineOptions = {}
): Promise<{
  pipelineSummary: PipelineSummary;
  anchorHealth: AnchorHealthSummary;
  tasksCount: number;
}> {
  const fetchFn = options.fetchFn ?? fetch;
  const allowPrivateUrls = options.allowPrivateUrls ?? false;
  const timeoutMs = options.timeoutMs ?? 8000;

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      backlinks: true,
      sitePages: { orderBy: [{ wordCount: "desc" }, { createdAt: "asc" }] },
    },
  });

  if (!project) {
    throw new Error("Project not found");
  }

  const appSettings = await prisma.appSetting.findUnique({
    where: { id: "default" },
  });
  const serperKey =
    options.serperApiKey !== undefined
      ? options.serperApiKey
      : appSettings?.serperApiKey || process.env.SERPER_API_KEY || null;

  const tasks: CandidateTask[] = [];
  const brandSlug = project.domain.split(".")[0]?.toLowerCase() ?? project.domain;

  // --- 1. Backlink Equity & Reclamation Tasks ---
  for (const b of project.backlinks) {
    if (b.status === "BROKEN_TARGET") {
      let fromPath = "/";
      try {
        fromPath = new URL(b.targetUrl).pathname || "/";
      } catch {
        fromPath = "/";
      }
      const redirectTo = b.suggestedRedirectTarget || `https://${project.domain}/`;
      const nginx = `rewrite ^${fromPath}$ ${redirectTo} permanent;`;
      const htaccess = `Redirect 301 ${fromPath} ${redirectTo}`;

      tasks.push({
        taskKey: `broken-target:${b.id}`,
        category: "FIX_BROKEN_TARGET_301",
        priority: "HIGH",
        impactScore: 95,
        title: `Recover 404 backlink from ${b.sourceDomain}`,
        description: `${b.sourceUrl} links to ${b.targetUrl} which returns HTTP ${
          b.targetHttpStatus ?? 404
        }. Add a 301 redirect immediately to stop leaking link equity.`,
        targetUrl: b.targetUrl,
        sourceUrl: b.sourceUrl,
        actionLabel: "Copy 301 Redirect Rule",
        actionPayload: `${nginx}\n${htaccess}`,
      });
    } else if (b.status === "LINK_REMOVED") {
      const pitch = buildOutreachTemplates("LINK_REMOVED", {
        sourceUrl: b.sourceUrl,
        sourceDomain: b.sourceDomain,
        targetUrl: b.targetUrl,
        projectDomain: project.domain,
        expectedAnchor: b.expectedAnchor,
      });
      tasks.push({
        taskKey: `reclaim-removed:${b.id}`,
        category: "RECLAIM_LOST_LINK",
        priority: "HIGH",
        impactScore: 85,
        title: `Reclaim missing/unlinked mention on ${b.sourceDomain}`,
        description: `No active link to ${project.domain} was detected on ${b.sourceUrl}. Pitch the editor to add or restore the link.`,
        targetUrl: b.targetUrl,
        sourceUrl: b.sourceUrl,
        actionLabel: "Copy Outreach Email",
        actionPayload: `Subject: ${pitch.subject}\n\n${pitch.draft}`,
      });
    } else if (b.status === "NOFOLLOW_ONLY") {
      const pitch = buildOutreachTemplates("NOFOLLOW_ONLY", {
        sourceUrl: b.sourceUrl,
        sourceDomain: b.sourceDomain,
        targetUrl: b.targetUrl,
        projectDomain: project.domain,
        foundAnchor: b.foundAnchor,
        relType: b.relType,
      });
      tasks.push({
        taskKey: `upgrade-nofollow:${b.id}`,
        category: "UPGRADE_NOFOLLOW",
        priority: "MEDIUM",
        impactScore: 60,
        title: `Request dofollow upgrade on ${b.sourceDomain}`,
        description: `Backlink is live but carries rel="${b.relType}". If it is an organic editorial citation, ask to remove nofollow.`,
        targetUrl: b.targetUrl,
        sourceUrl: b.sourceUrl,
        actionLabel: "Copy Outreach Email",
        actionPayload: `Subject: ${pitch.subject}\n\n${pitch.draft}`,
      });
    } else if (b.status === "REDIRECTED") {
      const pitch = buildOutreachTemplates("REDIRECTED", {
        sourceUrl: b.sourceUrl,
        sourceDomain: b.sourceDomain,
        targetUrl: b.targetUrl,
        projectDomain: project.domain,
        foundAnchor: b.foundAnchor,
        finalTargetUrl: b.finalTargetUrl,
      });
      tasks.push({
        taskKey: `flatten-redirect:${b.id}`,
        category: "FLATTEN_REDIRECT",
        priority: "LOW",
        impactScore: 45,
        title: `Update redirected backlink on ${b.sourceDomain}`,
        description: `Link points to ${b.targetUrl} and redirects to ${
          b.finalTargetUrl ?? b.targetUrl
        }. Updating to the direct URL improves crawl efficiency.`,
        targetUrl: b.targetUrl,
        sourceUrl: b.sourceUrl,
        actionLabel: "Copy Outreach Email",
        actionPayload: `Subject: ${pitch.subject}\n\n${pitch.draft}`,
      });
    }
  }

  // --- 2. Site-Wide Internal Link Graph & Outbound Hygiene Scan ---
  const topPages = project.sitePages.slice(0, 8);
  const internalLinkTargetsByPage = new Map<string, Set<string>>();
  const outboundToCheck = new Map<string, { sourcePage: string; anchor: string }>();

  await Promise.all(
    topPages.map(async (page) => {
      const res = await safeFetch(page.url, {
        fetchFn,
        allowPrivateUrls,
        timeoutMs,
      });
      if (!res || !res.ok) return;
      const html = await res.text();
      const $ = cheerio.load(html);
      const targets = new Set<string>();

      for (const node of $("a[href]").toArray()) {
        const rawHref = $(node).attr("href")?.trim();
        if (
          !rawHref ||
          rawHref.startsWith("#") ||
          rawHref.startsWith("mailto:") ||
          rawHref.startsWith("tel:") ||
          rawHref.startsWith("javascript:")
        ) {
          continue;
        }
        try {
          const resolved = new URL(rawHref, page.url);
          resolved.hash = "";
          const host = resolved.hostname.replace(/^www\./, "").toLowerCase();
          if (host === project.domain.toLowerCase()) {
            targets.add(normalizeComparableUrl(resolved.toString()));
          } else if (
            (resolved.protocol === "http:" || resolved.protocol === "https:") &&
            outboundToCheck.size < 10 &&
            !outboundToCheck.has(resolved.toString())
          ) {
            outboundToCheck.set(resolved.toString(), {
              sourcePage: page.url,
              anchor: $(node).text().replace(/\s+/g, " ").trim() || resolved.toString(),
            });
          }
        } catch {
          // ignore
        }
      }
      internalLinkTargetsByPage.set(normalizeComparableUrl(page.url), targets);
    })
  );

  // Find missing internal links between topically overlapping pages
  let missingInternalLinks = 0;
  for (const targetPage of topPages) {
    const targetComp = normalizeComparableUrl(targetPage.url);
    const targetKeywords = parseJsonArray(targetPage.keywordsJson);
    if (targetKeywords.length === 0) continue;

    // Count how many scanned pages already link to targetPage
    let incomingCount = 0;
    for (const [srcComp, targets] of internalLinkTargetsByPage.entries()) {
      if (srcComp !== targetComp && targets.has(targetComp)) {
        incomingCount++;
      }
    }

    if (incomingCount <= 1) {
      // Find best matching sibling page that doesn't link to targetPage yet
      let bestSibling: { url: string; title: string | null; overlap: number } | null =
        null;

      for (const sib of topPages) {
        const sibComp = normalizeComparableUrl(sib.url);
        if (sibComp === targetComp) continue;
        const sibTargets = internalLinkTargetsByPage.get(sibComp);
        if (sibTargets && sibTargets.has(targetComp)) continue;

        const sibKeywords = parseJsonArray(sib.keywordsJson);
        const overlap = targetKeywords.filter(
          (k) =>
            sibKeywords.includes(k) ||
            (sib.title ?? "").toLowerCase().includes(k)
        ).length;

        if (!bestSibling || overlap > bestSibling.overlap) {
          bestSibling = { url: sib.url, title: sib.title, overlap };
        }
      }

      if (bestSibling && missingInternalLinks < 5) {
        missingInternalLinks++;
        const anchor =
          targetPage.h1 ||
          targetPage.title?.split("|")[0]?.trim() ||
          targetKeywords.slice(0, 3).join(" ");
        tasks.push({
          taskKey: `internal-link:${bestSibling.url}->${targetPage.url}`,
          category: "ADD_INTERNAL_LINK",
          priority: "MEDIUM",
          impactScore: 76,
          title: `Add internal link from ${new URL(bestSibling.url).pathname || "/"} to boost target`,
          description: `${targetPage.url} has low internal link support (${incomingCount} scanned referrer). Adding a contextual link from "${
            bestSibling.title ?? bestSibling.url
          }" passes authority immediately.`,
          targetUrl: targetPage.url,
          sourceUrl: bestSibling.url,
          actionLabel: "Copy Internal Link HTML",
          actionPayload: `<a href="${targetPage.url}">${anchor}</a>`,
        });
      }
    }
  }

  // Check sampled outbound links for broken 404s
  let brokenOutboundLinks = 0;
  await Promise.all(
    Array.from(outboundToCheck.entries()).map(async ([extUrl, info]) => {
      const extRes = await safeFetch(extUrl, {
        fetchFn,
        allowPrivateUrls,
        timeoutMs,
      });
      if (!extRes || extRes.status >= 400) {
        brokenOutboundLinks++;
        tasks.push({
          taskKey: `broken-outbound:${info.sourcePage}->${extUrl}`,
          category: "FIX_BROKEN_OUTBOUND",
          priority: "MEDIUM",
          impactScore: 72,
          title: `Fix dead outbound link (HTTP ${extRes?.status ?? "ERR"}) on ${
            new URL(info.sourcePage).pathname || "/"
          }`,
          description: `Your page ${info.sourcePage} links out to ${extUrl} ("${info.anchor}"), which is broken. Remove or replace it to keep page trust high.`,
          targetUrl: extUrl,
          sourceUrl: info.sourcePage,
          actionLabel: "Copy Broken URL",
          actionPayload: extUrl,
        });
      }
    })
  );

  // --- 3. Thin / Non-Linkable Asset Upgrades ---
  for (const page of project.sitePages.slice(0, 10)) {
    if (
      typeof page.wordCount === "number" &&
      page.wordCount > 0 &&
      page.wordCount < 450
    ) {
      const kws = parseJsonArray(page.keywordsJson).slice(0, 3).join(", ");
      tasks.push({
        taskKey: `upgrade-asset:${page.url}`,
        category: "UPGRADE_LINKABLE_ASSET",
        priority: "MEDIUM",
        impactScore: 68,
        title: `Expand thin page (${page.wordCount} words) to earn natural links`,
        description: `${page.url} (${
          page.title ?? "Untitled"
        }) is only ${page.wordCount} words. Add original stats, FAQs, or a practical checklist around ${
          kws || project.domain
        } so external writers cite it.`,
        targetUrl: page.url,
        sourceUrl: null,
        actionLabel: "Copy Content Brief",
        actionPayload: `Target Page: ${page.url}\nRecommended Depth: 900+ words\nKey Topics: ${
          kws || project.domain
        }\nAdd: 1) Original data/benchmark table 2) Step-by-step checklist 3) FAQ schema`,
      });
    }
  }

  // --- 4. Anchor Diversity Check ---
  const anchorHealth = analyzeAnchorDiversity(project.backlinks, project.domain);
  if (anchorHealth.warning) {
    tasks.push({
      taskKey: `anchor-diversity:${project.id}`,
      category: "DIVERSIFY_ANCHORS",
      priority: "MEDIUM",
      impactScore: 65,
      title: `Rebalance anchor text profile (Score: ${anchorHealth.diversityScore}/100)`,
      description: anchorHealth.warning,
      targetUrl: `https://${project.domain}/`,
      sourceUrl: null,
      actionLabel: "Copy Branded Anchor Targets",
      actionPayload: `Use natural anchors on upcoming links:\n- ${project.name}\n- ${project.domain}\n- https://${project.domain}/`,
    });
  }

  // --- 5. Unlinked Brand Mentions & Resource Prospecting via Serper ---
  let prospectsFound = 0;
  if (serperKey) {
    const trackedSourceSet = new Set(
      project.backlinks.map((b) => normalizeComparableUrl(b.sourceUrl))
    );
    const seenProspectUrls = new Set<string>();
    const topicKeywords = Array.from(
      new Set(
        project.sitePages
          .flatMap((p) => parseJsonArray(p.keywordsJson))
          .filter((w) => w !== brandSlug && w.length >= 4)
      )
    ).slice(0, 2);

    const searchQueries: Array<{ q: string; kind: "mention" | "prospect" }> = [
      { q: brandSlug, kind: "mention" },
    ];
    if (topicKeywords.length > 0) {
      searchQueries.push({
        q: `${topicKeywords.join(" ")} resources`,
        kind: "prospect",
      });
    }

    for (const sq of searchQueries) {
      try {
        const res = await fetchFn("https://google.serper.dev/search", {
          method: "POST",
          headers: {
            "X-API-KEY": serperKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ q: sq.q }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) continue;
        const data = (await res.json()) as {
          organic?: Array<{ link?: string; title?: string; snippet?: string }>;
        };
        for (const item of (data.organic ?? []).slice(0, 5)) {
          if (!item.link) continue;
          const host = extractDomain(item.link);
          const compUrl = normalizeComparableUrl(item.link);
          if (
            host === project.domain.toLowerCase() ||
            host.startsWith("google.") ||
            trackedSourceSet.has(compUrl) ||
            seenProspectUrls.has(compUrl)
          ) {
            continue;
          }
          seenProspectUrls.add(compUrl);
          prospectsFound++;
          const targetPage = project.sitePages[0]?.url ?? `https://${project.domain}/`;
          const isMention = sq.kind === "mention";
          tasks.push({
            taskKey: `prospect:${item.link}`,
            category: isMention ? "PITCH_UNLINKED_MENTION" : "OUTREACH_PROSPECT",
            priority: isMention ? "HIGH" : "LOW",
            impactScore: isMention ? 82 : 55,
            title: isMention
              ? `Turn brand mention on ${host} into a backlink`
              : `Pitch resource page on ${host}`,
            description:
              item.snippet ||
              `${item.title ?? item.link} is relevant to ${project.domain}.`,
            targetUrl: targetPage,
            sourceUrl: item.link,
            actionLabel: "Copy Outreach Email",
            actionPayload: isMention
              ? `Subject: Quick thanks + link for ${project.name} on ${host}\n\nHi there,\n\nThanks for mentioning ${project.name} on ${item.link}!\n\nIf it's helpful for your readers to visit directly, here is our link:\n${targetPage}\n\nBest,\n[Your Name]`
              : `Subject: Resource suggestion for your ${topicKeywords.join(
                  " "
                )} page\n\nHi there,\n\nI saw your helpful resource page (${item.link}) on ${topicKeywords.join(
                  " "
                )}.\n\nWe published a comprehensive guide at ${targetPage} that might be a strong addition for your readers.\n\nBest,\n[Your Name]`,
          });
          if (prospectsFound >= 6) break;
        }
      } catch {
        // non-fatal
      }
    }
  }

  // --- 6. Persist Prioritized Tasks (Preserving user DONE/DISMISSED status) ---
  for (const t of tasks) {
    await prisma.improvementTask.upsert({
      where: {
        projectId_taskKey: { projectId, taskKey: t.taskKey },
      },
      update: {
        category: t.category,
        priority: t.priority,
        impactScore: t.impactScore,
        title: t.title,
        description: t.description,
        targetUrl: t.targetUrl,
        sourceUrl: t.sourceUrl,
        actionLabel: t.actionLabel,
        actionPayload: t.actionPayload,
      },
      create: {
        projectId,
        ...t,
        status: "OPEN",
      },
    });
  }

  const pipelineSummary: PipelineSummary = {
    lastRunAt: new Date().toISOString(),
    stages: {
      pagesAnalyzed: project.sitePages.length,
      backlinksAudited: project.backlinks.length,
      internalLinksChecked: internalLinkTargetsByPage.size,
      missingInternalLinks,
      brokenOutboundLinks,
      prospectsFound,
      tasksGenerated: tasks.length,
    },
  };

  await prisma.project.update({
    where: { id: projectId },
    data: {
      pipelineSummaryJson: JSON.stringify(pipelineSummary),
      anchorHealthJson: JSON.stringify(anchorHealth),
    },
  });

  return {
    pipelineSummary,
    anchorHealth,
    tasksCount: tasks.length,
  };
}

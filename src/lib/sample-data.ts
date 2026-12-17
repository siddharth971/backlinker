import { prisma } from "./prisma";
import { buildOutreachTemplates } from "./outreach";

export const SAMPLE_CSV_TEMPLATE = `Referring Page URL,Target URL,Anchor Text,Domain Rating
https://www.iana.org/help/example-domains,https://example.org/,IANA Example Domains,92
https://en.wikipedia.org/wiki/Example.com,https://example.com/,example.com,97
https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/404,https://example.com/missing-guide,HTTP guide,95`;

export async function createDemoProjectWithAudit() {
  const existing = await prisma.project.findFirst({
    where: { domain: "example.com" },
    include: { _count: { select: { backlinks: true } } },
  });

  if (existing && existing._count.backlinks > 0) {
    return existing;
  }

  const project =
    existing ??
    (await prisma.project.create({
      data: {
        name: "Demo SaaS Site",
        domain: "example.com",
      },
    }));

  const now = new Date();
  const demoBacklinks = [
    {
      sourceUrl: "https://www.iana.org/help/example-domains",
      targetUrl: "https://example.com/",
      sourceDomain: "iana.org",
      expectedAnchor: "example.com",
      domainRating: 92,
      status: "LIVE",
      sourceHttpStatus: 200,
      targetHttpStatus: 200,
      finalTargetUrl: "https://example.com/",
      relType: "dofollow",
      foundAnchor: "example.com",
      contextSnippet:
        "As described in RFC 2606 and RFC 6761, a number of domains such as example.com and example.org are maintained for documentation purposes.",
      healthScore: 100,
      issueSummary: "Healthy dofollow backlink passing full equity to https://example.com/.",
      suggestedAction: "No action needed. Keep monitoring periodically for link drift.",
      responseTimeMs: 245,
      lastCheckedAt: now,
    },
    {
      sourceUrl: "https://techpulse-journal.example/seo-tools-roundup",
      targetUrl: "https://example.com/blog/2024-seo-study",
      sourceDomain: "techpulse-journal.example",
      expectedAnchor: "2024 SEO benchmark study",
      domainRating: 78,
      status: "BROKEN_TARGET",
      sourceHttpStatus: 200,
      targetHttpStatus: 404,
      finalTargetUrl: "https://example.com/blog/2024-seo-study",
      relType: "dofollow",
      foundAnchor: "2024 SEO benchmark study",
      contextSnippet:
        "According to the 2024 SEO benchmark study, technical link reclamation recovers up to 18% of lost referral authority.",
      healthScore: 15,
      issueSummary:
        "Referring page links to https://example.com/blog/2024-seo-study, which returns HTTP 404. Link equity is being lost!",
      suggestedAction:
        "Add a 301 redirect from https://example.com/blog/2024-seo-study to https://example.com/blog/ immediately.",
      suggestedRedirectTarget: "https://example.com/blog/",
      ...(() => {
        const t = buildOutreachTemplates("BROKEN_TARGET", {
          sourceUrl: "https://techpulse-journal.example/seo-tools-roundup",
          sourceDomain: "techpulse-journal.example",
          targetUrl: "https://example.com/blog/2024-seo-study",
          projectDomain: "example.com",
          foundAnchor: "2024 SEO benchmark study",
          suggestedRedirectTarget: "https://example.com/blog/",
        });
        return { outreachSubject: t.subject, outreachDraft: t.draft };
      })(),
      responseTimeMs: 412,
      lastCheckedAt: now,
    },
    {
      sourceUrl: "https://growthstack.example/resources/link-building",
      targetUrl: "https://example.com/features/audit",
      sourceDomain: "growthstack.example",
      expectedAnchor: "backlink audit checklist",
      domainRating: 71,
      status: "LINK_REMOVED",
      sourceHttpStatus: 200,
      targetHttpStatus: 200,
      finalTargetUrl: "https://example.com/features/audit",
      relType: null,
      foundAnchor: null,
      contextSnippet: null,
      healthScore: 10,
      issueSummary: "Backlink to example.com was not found on the referring page.",
      suggestedAction:
        "Reach out to the author/editor to ask why the citation was removed and offer an updated link.",
      ...(() => {
        const t = buildOutreachTemplates("LINK_REMOVED", {
          sourceUrl: "https://growthstack.example/resources/link-building",
          sourceDomain: "growthstack.example",
          targetUrl: "https://example.com/features/audit",
          projectDomain: "example.com",
          expectedAnchor: "backlink audit checklist",
        });
        return { outreachSubject: t.subject, outreachDraft: t.draft };
      })(),
      responseTimeMs: 380,
      lastCheckedAt: now,
    },
    {
      sourceUrl: "https://indiemakers.example/weekly-digest-44",
      targetUrl: "https://example.com/pricing",
      sourceDomain: "indiemakers.example",
      expectedAnchor: "Backlinker",
      domainRating: 64,
      status: "NOFOLLOW_ONLY",
      sourceHttpStatus: 200,
      targetHttpStatus: 200,
      finalTargetUrl: "https://example.com/pricing",
      relType: "nofollow",
      foundAnchor: "Backlinker",
      contextSnippet:
        "This week we tested Backlinker to track broken referral links across five client domains.",
      healthScore: 65,
      issueSummary:
        'Link is live (HTTP 200) with anchor "Backlinker", but carries rel="nofollow".',
      suggestedAction:
        "If this is an organic editorial citation rather than a paid/UGC link, politely request removing the nofollow attribute.",
      ...(() => {
        const t = buildOutreachTemplates("NOFOLLOW_ONLY", {
          sourceUrl: "https://indiemakers.example/weekly-digest-44",
          sourceDomain: "indiemakers.example",
          targetUrl: "https://example.com/pricing",
          projectDomain: "example.com",
          foundAnchor: "Backlinker",
          relType: "nofollow",
        });
        return { outreachSubject: t.subject, outreachDraft: t.draft };
      })(),
      responseTimeMs: 295,
      lastCheckedAt: now,
    },
    {
      sourceUrl: "https://saasweekly.example/top-marketing-utilities",
      targetUrl: "https://example.com/old-guide",
      sourceDomain: "saasweekly.example",
      expectedAnchor: "SEO link guide",
      domainRating: 69,
      status: "REDIRECTED",
      sourceHttpStatus: 200,
      targetHttpStatus: 301,
      finalTargetUrl: "https://example.com/guides/backlink-health",
      relType: "dofollow",
      foundAnchor: "SEO link guide",
      contextSnippet:
        "Start with their comprehensive SEO link guide before launching any outreach campaign.",
      healthScore: 75,
      issueSummary:
        "Backlink passes through 1 redirect hop(s) before reaching https://example.com/guides/backlink-health.",
      suggestedAction:
        "Optionally ask the publisher to point directly to the canonical destination URL.",
      ...(() => {
        const t = buildOutreachTemplates("REDIRECTED", {
          sourceUrl: "https://saasweekly.example/top-marketing-utilities",
          sourceDomain: "saasweekly.example",
          targetUrl: "https://example.com/old-guide",
          projectDomain: "example.com",
          foundAnchor: "SEO link guide",
          finalTargetUrl: "https://example.com/guides/backlink-health",
        });
        return { outreachSubject: t.subject, outreachDraft: t.draft };
      })(),
      responseTimeMs: 310,
      lastCheckedAt: now,
    },
  ];

  for (const item of demoBacklinks) {
    await prisma.backlink.upsert({
      where: {
        projectId_sourceUrl_targetUrl: {
          projectId: project.id,
          sourceUrl: item.sourceUrl,
          targetUrl: item.targetUrl,
        },
      },
      update: item,
      create: {
        projectId: project.id,
        ...item,
      },
    });
  }

  await prisma.auditRun.create({
    data: {
      projectId: project.id,
      status: "COMPLETED",
      totalCount: demoBacklinks.length,
      checkedCount: demoBacklinks.length,
      liveCount: 1,
      issueCount: 4,
      startedAt: now,
      completedAt: now,
    },
  });

  return project;
}

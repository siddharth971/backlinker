import { crawlBacklink, type CrawlOptions } from "./crawler";
import { prisma } from "./prisma";

export async function auditSingleBacklink(
  backlinkId: string,
  auditRunId?: string,
  options?: CrawlOptions
) {
  const backlink = await prisma.backlink.findUnique({
    where: { id: backlinkId },
    include: { project: true },
  });

  if (!backlink) {
    throw new Error("Backlink not found");
  }

  const result = await crawlBacklink(
    {
      sourceUrl: backlink.sourceUrl,
      targetUrl: backlink.targetUrl,
      projectDomain: backlink.project.domain,
      expectedAnchor: backlink.expectedAnchor,
    },
    options
  );

  const now = new Date();

  const [updated] = await prisma.$transaction([
    prisma.backlink.update({
      where: { id: backlink.id },
      data: {
        status: result.status,
        sourceHttpStatus: result.sourceHttpStatus,
        targetHttpStatus: result.targetHttpStatus,
        finalTargetUrl: result.finalTargetUrl,
        relType: result.relType,
        foundAnchor: result.foundAnchor,
        contextSnippet: result.contextSnippet,
        healthScore: result.healthScore,
        issueSummary: result.issueSummary,
        suggestedAction: result.suggestedAction,
        suggestedRedirectTarget: result.suggestedRedirectTarget,
        outreachSubject: result.outreachSubject,
        outreachDraft: result.outreachDraft,
        lastCheckedAt: now,
        responseTimeMs: result.responseTimeMs,
        errorMessage: result.errorMessage,
      },
    }),
    prisma.backlinkCheck.create({
      data: {
        backlinkId: backlink.id,
        auditRunId: auditRunId ?? null,
        status: result.status,
        sourceHttpStatus: result.sourceHttpStatus,
        targetHttpStatus: result.targetHttpStatus,
        relType: result.relType,
        foundAnchor: result.foundAnchor,
        healthScore: result.healthScore,
        responseTimeMs: result.responseTimeMs,
        errorMessage: result.errorMessage,
        checkedAt: now,
      },
    }),
  ]);

  return updated;
}

export async function runProjectAudit(
  projectId: string,
  options?: { onlyPending?: boolean; limit?: number; crawlOptions?: CrawlOptions }
) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new Error("Project not found");
  }

  const backlinks = await prisma.backlink.findMany({
    where: {
      projectId,
      ...(options?.onlyPending ? { status: "PENDING" } : {}),
    },
    orderBy: [{ lastCheckedAt: "asc" }, { createdAt: "asc" }],
    take: options?.limit ?? 100,
  });

  const auditRun = await prisma.auditRun.create({
    data: {
      projectId,
      status: "RUNNING",
      totalCount: backlinks.length,
    },
  });

  if (backlinks.length === 0) {
    return prisma.auditRun.update({
      where: { id: auditRun.id },
      data: { status: "COMPLETED", completedAt: new Date() },
    });
  }

  let checkedCount = 0;
  let liveCount = 0;
  let issueCount = 0;

  // Bounded concurrency queue (4 workers)
  const concurrency = 4;
  let cursor = 0;

  async function worker() {
    while (cursor < backlinks.length) {
      const idx = cursor++;
      const item = backlinks[idx];
      if (!item) continue;

      try {
        const updated = await auditSingleBacklink(
          item.id,
          auditRun.id,
          options?.crawlOptions
        );
        checkedCount++;
        if (updated.status === "LIVE") {
          liveCount++;
        } else {
          issueCount++;
        }
      } catch {
        checkedCount++;
        issueCount++;
      }
    }
  }

  try {
    await Promise.all(
      Array.from({ length: Math.min(concurrency, backlinks.length) }, () => worker())
    );

    return await prisma.auditRun.update({
      where: { id: auditRun.id },
      data: {
        status: "COMPLETED",
        checkedCount,
        liveCount,
        issueCount,
        completedAt: new Date(),
      },
    });
  } catch (err) {
    await prisma.auditRun.update({
      where: { id: auditRun.id },
      data: {
        status: "FAILED",
        checkedCount,
        liveCount,
        issueCount,
        completedAt: new Date(),
      },
    });
    throw err;
  }
}

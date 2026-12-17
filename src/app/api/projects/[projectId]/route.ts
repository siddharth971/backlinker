import { NextResponse } from "next/server";
import { enqueueAutonomousPipeline } from "@/lib/autopilot";
import { prisma } from "@/lib/prisma";

export async function GET(
  request: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await context.params;
  const { searchParams } = new URL(request.url);
  const status = searchParams.get("status");
  const query = searchParams.get("q")?.trim();

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      auditRuns: {
        orderBy: { startedAt: "desc" },
        take: 5,
      },
    },
  });

  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const [allBacklinks, sitePages, autopilotLogs, linkOptimizations, improvementTasks] =
    await Promise.all([
      prisma.backlink.findMany({
        where: { projectId },
        orderBy: [{ domainRating: "desc" }, { createdAt: "desc" }],
      }),
      prisma.sitePage.findMany({
        where: { projectId },
        orderBy: [{ wordCount: "desc" }, { createdAt: "asc" }],
      }),
      prisma.autopilotLog.findMany({
        where: { projectId },
        orderBy: { createdAt: "desc" },
        take: 25,
      }),
      prisma.linkOptimization.findMany({
        where: { projectId },
        orderBy: { updatedAt: "desc" },
      }),
      prisma.improvementTask.findMany({
        where: { projectId },
        orderBy: [{ impactScore: "desc" }, { createdAt: "desc" }],
      }),
    ]);

  const filtered = allBacklinks.filter((b) => {
    if (status && status !== "ALL") {
      if (status === "ISSUES") {
        if (b.status === "LIVE" || b.status === "PENDING") return false;
      } else if (b.status !== status) {
        return false;
      }
    }
    if (query) {
      const q = query.toLowerCase();
      return (
        b.sourceUrl.toLowerCase().includes(q) ||
        b.targetUrl.toLowerCase().includes(q) ||
        b.sourceDomain.toLowerCase().includes(q) ||
        (b.foundAnchor?.toLowerCase().includes(q) ?? false) ||
        (b.expectedAnchor?.toLowerCase().includes(q) ?? false)
      );
    }
    return true;
  });

  const statusCounts: Record<string, number> = {};
  const relCounts: Record<string, number> = {};
  const anchorMap = new Map<string, number>();
  let scoreSum = 0;
  let scoreCount = 0;

  for (const b of allBacklinks) {
    statusCounts[b.status] = (statusCounts[b.status] ?? 0) + 1;
    if (b.relType) {
      relCounts[b.relType] = (relCounts[b.relType] ?? 0) + 1;
    }
    const anchor = b.foundAnchor || b.expectedAnchor;
    if (anchor) {
      anchorMap.set(anchor, (anchorMap.get(anchor) ?? 0) + 1);
    }
    if (typeof b.healthScore === "number") {
      scoreSum += b.healthScore;
      scoreCount++;
    }
  }

  const topAnchors = Array.from(anchorMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([anchor, count]) => ({ anchor, count }));

  return NextResponse.json({
    project,
    backlinks: filtered,
    sitePages,
    autopilotLogs,
    linkOptimizations,
    improvementTasks,
    summary: {
      total: allBacklinks.length,
      sitePagesCount: sitePages.length,
      avgHealthScore: scoreCount > 0 ? Math.round(scoreSum / scoreCount) : null,
      statusCounts,
      relCounts,
      topAnchors,
    },
  });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await context.params;
  try {
    const body = (await request.json()) as {
      autopilotEnabled?: boolean;
      autopilotIntervalMinutes?: number;
      runNow?: boolean;
    };

    const existing = await prisma.project.findUnique({ where: { id: projectId } });
    if (!existing) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    const intervalMinutes =
      typeof body.autopilotIntervalMinutes === "number" &&
      body.autopilotIntervalMinutes >= 15
        ? Math.floor(body.autopilotIntervalMinutes)
        : existing.autopilotIntervalMinutes;

    const autopilotEnabled =
      typeof body.autopilotEnabled === "boolean"
        ? body.autopilotEnabled
        : existing.autopilotEnabled;

    const nextRunAt = autopilotEnabled
      ? existing.nextRunAt ?? new Date(Date.now() + intervalMinutes * 60_000)
      : null;

    const project = await prisma.project.update({
      where: { id: projectId },
      data: {
        autopilotEnabled,
        autopilotIntervalMinutes: intervalMinutes,
        nextRunAt,
      },
    });

    if (body.runNow) {
      enqueueAutonomousPipeline(project.id);
    }

    return NextResponse.json({ project });
  } catch {
    return NextResponse.json({ error: "Failed to update autopilot settings" }, { status: 400 });
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await context.params;
  await prisma.project.delete({ where: { id: projectId } });
  return NextResponse.json({ deleted: true });
}

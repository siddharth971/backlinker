import { NextResponse } from "next/server";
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

  const allBacklinks = await prisma.backlink.findMany({
    where: { projectId },
    orderBy: [{ domainRating: "desc" }, { createdAt: "desc" }],
  });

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
    summary: {
      total: allBacklinks.length,
      avgHealthScore: scoreCount > 0 ? Math.round(scoreSum / scoreCount) : null,
      statusCounts,
      relCounts,
      topAnchors,
    },
  });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await context.params;
  await prisma.project.delete({ where: { id: projectId } });
  return NextResponse.json({ deleted: true });
}

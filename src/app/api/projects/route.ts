import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { normalizeDomain } from "@/lib/url-utils";

export async function GET() {
  const projects = await prisma.project.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      auditRuns: {
        orderBy: { startedAt: "desc" },
        take: 1,
      },
      _count: {
        select: { backlinks: true },
      },
    },
  });

  const enriched = await Promise.all(
    projects.map(async (p) => {
      const grouped = await prisma.backlink.groupBy({
        by: ["status"],
        where: { projectId: p.id },
        _count: true,
      });

      const statusCounts: Record<string, number> = {};
      for (const row of grouped) {
        statusCounts[row.status] = row._count;
      }

      const avg = await prisma.backlink.aggregate({
        where: { projectId: p.id, healthScore: { not: null } },
        _avg: { healthScore: true },
      });

      return {
        id: p.id,
        name: p.name,
        domain: p.domain,
        createdAt: p.createdAt,
        totalBacklinks: p._count.backlinks,
        avgHealthScore: avg._avg.healthScore ? Math.round(avg._avg.healthScore) : null,
        statusCounts,
        latestAudit: p.auditRuns[0] ?? null,
      };
    })
  );

  return NextResponse.json({ projects: enriched });
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { name?: string; domain?: string };
    const domain = normalizeDomain(body.domain ?? "");
    const name = body.name?.trim() || domain;

    if (!domain || !domain.includes(".")) {
      return NextResponse.json(
        { error: "Please provide a valid domain (e.g., example.com)." },
        { status: 400 }
      );
    }

    const project = await prisma.project.create({
      data: { name, domain },
    });

    return NextResponse.json({ project }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
  }
}

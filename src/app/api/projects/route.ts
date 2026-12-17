import { NextResponse } from "next/server";
import {
  enqueueAutonomousPipeline,
  ensureAutopilotSchedulerStarted,
} from "@/lib/autopilot";
import { prisma } from "@/lib/prisma";
import { normalizeDomain } from "@/lib/url-utils";

export async function GET() {
  await ensureAutopilotSchedulerStarted();

  const projects = await prisma.project.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      auditRuns: {
        orderBy: { startedAt: "desc" },
        take: 1,
      },
      _count: {
        select: { backlinks: true, sitePages: true },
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
        autopilotEnabled: p.autopilotEnabled,
        autopilotIntervalMinutes: p.autopilotIntervalMinutes,
        autopilotStatus: p.autopilotStatus,
        autopilotMessage: p.autopilotMessage,
        nextRunAt: p.nextRunAt,
        createdAt: p.createdAt,
        totalBacklinks: p._count.backlinks,
        totalSitePages: p._count.sitePages,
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
    const body = (await request.json()) as {
      name?: string;
      domain?: string;
      autopilotEnabled?: boolean;
      autopilotIntervalMinutes?: number;
      autoStart?: boolean;
    };
    const domain = normalizeDomain(body.domain ?? "");
    const name = body.name?.trim() || domain;

    if (!domain || !domain.includes(".")) {
      return NextResponse.json(
        { error: "Please provide a valid domain (e.g., example.com)." },
        { status: 400 }
      );
    }

    const autopilotEnabled = body.autopilotEnabled ?? true;
    const intervalMinutes =
      typeof body.autopilotIntervalMinutes === "number" &&
      body.autopilotIntervalMinutes >= 15
        ? Math.floor(body.autopilotIntervalMinutes)
        : 360;

    const project = await prisma.project.create({
      data: {
        name,
        domain,
        autopilotEnabled,
        autopilotIntervalMinutes: intervalMinutes,
        autopilotStatus: body.autoStart === false ? "IDLE" : "DISCOVERING_SITEMAP",
        autopilotMessage:
          body.autoStart === false
            ? "Ready"
            : `Starting autonomous SEO & backlink pipeline for ${domain}...`,
      },
    });

    if (body.autoStart !== false) {
      enqueueAutonomousPipeline(project.id);
    }

    return NextResponse.json({ project }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
  }
}

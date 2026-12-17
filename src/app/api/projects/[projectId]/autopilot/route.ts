import { NextResponse } from "next/server";
import { enqueueAutonomousPipeline, isProjectAutopilotActive } from "@/lib/autopilot";
import { prisma } from "@/lib/prisma";

export async function POST(
  _request: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await context.params;
  const project = await prisma.project.findUnique({ where: { id: projectId } });

  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const alreadyRunning = isProjectAutopilotActive(projectId);
  const started = enqueueAutonomousPipeline(projectId);

  if (started) {
    await prisma.project.update({
      where: { id: projectId },
      data: {
        autopilotStatus: "DISCOVERING_SITEMAP",
        autopilotMessage: `Starting autonomous cycle for ${project.domain}...`,
      },
    });
  }

  return NextResponse.json({
    started,
    alreadyRunning,
    autopilotStatus: started ? "DISCOVERING_SITEMAP" : project.autopilotStatus,
  });
}

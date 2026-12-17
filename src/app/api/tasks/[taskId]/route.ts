import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ taskId: string }> }
) {
  const { taskId } = await context.params;
  try {
    const body = (await request.json()) as { status?: string };
    const status = body.status;
    if (status !== "OPEN" && status !== "DONE" && status !== "DISMISSED") {
      return NextResponse.json({ error: "Invalid status" }, { status: 400 });
    }
    const task = await prisma.improvementTask.update({
      where: { id: taskId },
      data: { status },
    });
    return NextResponse.json({ task });
  } catch {
    return NextResponse.json({ error: "Failed to update task" }, { status: 400 });
  }
}

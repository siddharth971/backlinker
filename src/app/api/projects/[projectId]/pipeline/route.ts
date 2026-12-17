import { NextResponse } from "next/server";
import { runBacklinkImprovementEngine } from "@/lib/improvement-engine";

export async function POST(
  _request: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await context.params;
  try {
    const result = await runBacklinkImprovementEngine(projectId);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Pipeline failed" },
      { status: 400 }
    );
  }
}

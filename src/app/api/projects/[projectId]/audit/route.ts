import { NextResponse } from "next/server";
import { runProjectAudit } from "@/lib/audit-runner";

export async function POST(
  request: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await context.params;
  let onlyPending = false;
  try {
    const body = (await request.json()) as { onlyPending?: boolean };
    onlyPending = Boolean(body.onlyPending);
  } catch {
    // Empty body is valid
  }

  try {
    const auditRun = await runProjectAudit(projectId, { onlyPending });
    return NextResponse.json({ auditRun });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Audit failed" },
      { status: 400 }
    );
  }
}

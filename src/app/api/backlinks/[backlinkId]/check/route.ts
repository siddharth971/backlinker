import { NextResponse } from "next/server";
import { auditSingleBacklink } from "@/lib/audit-runner";

export async function POST(
  _request: Request,
  context: { params: Promise<{ backlinkId: string }> }
) {
  const { backlinkId } = await context.params;
  try {
    const backlink = await auditSingleBacklink(backlinkId);
    return NextResponse.json({ backlink });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Check failed" },
      { status: 400 }
    );
  }
}

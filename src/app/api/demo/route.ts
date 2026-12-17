import { NextResponse } from "next/server";
import { createDemoProjectWithAudit } from "@/lib/sample-data";

export async function POST() {
  const project = await createDemoProjectWithAudit();
  return NextResponse.json({ project });
}

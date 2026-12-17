import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ backlinkId: string }> }
) {
  const { backlinkId } = await context.params;
  try {
    const body = (await request.json()) as {
      notes?: string;
      suggestedRedirectTarget?: string;
    };

    const backlink = await prisma.backlink.update({
      where: { id: backlinkId },
      data: {
        ...(body.notes !== undefined ? { notes: body.notes } : {}),
        ...(body.suggestedRedirectTarget !== undefined
          ? { suggestedRedirectTarget: body.suggestedRedirectTarget }
          : {}),
      },
    });

    return NextResponse.json({ backlink });
  } catch {
    return NextResponse.json({ error: "Failed to update backlink" }, { status: 400 });
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ backlinkId: string }> }
) {
  const { backlinkId } = await context.params;
  await prisma.backlink.delete({ where: { id: backlinkId } });
  return NextResponse.json({ deleted: true });
}

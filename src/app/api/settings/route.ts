import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

function maskSecret(val: string | null | undefined): string | null {
  if (!val) return null;
  if (val.length <= 6) return "••••••";
  return `${val.slice(0, 3)}••••${val.slice(-3)}`;
}

export async function GET() {
  const row = await prisma.appSetting.findUnique({ where: { id: "default" } });
  return NextResponse.json({
    hasSerperKey: Boolean(row?.serperApiKey || process.env.SERPER_API_KEY),
    hasDataforseo: Boolean(
      (row?.dataforseoLogin && row?.dataforseoPassword) ||
        (process.env.DATAFORSEO_LOGIN && process.env.DATAFORSEO_PASSWORD)
    ),
    serperKeyMasked: maskSecret(row?.serperApiKey),
    dataforseoLogin: row?.dataforseoLogin ?? null,
  });
}

export async function PUT(request: Request) {
  try {
    const body = (await request.json()) as {
      serperApiKey?: string | null;
      dataforseoLogin?: string | null;
      dataforseoPassword?: string | null;
    };

    const existing = await prisma.appSetting.findUnique({
      where: { id: "default" },
    });

    const data = {
      serperApiKey:
        body.serperApiKey !== undefined
          ? body.serperApiKey?.trim() || null
          : existing?.serperApiKey ?? null,
      dataforseoLogin:
        body.dataforseoLogin !== undefined
          ? body.dataforseoLogin?.trim() || null
          : existing?.dataforseoLogin ?? null,
      dataforseoPassword:
        body.dataforseoPassword !== undefined
          ? body.dataforseoPassword?.trim() || null
          : existing?.dataforseoPassword ?? null,
    };

    await prisma.appSetting.upsert({
      where: { id: "default" },
      update: data,
      create: { id: "default", ...data },
    });

    return NextResponse.json({
      saved: true,
      hasSerperKey: Boolean(data.serperApiKey || process.env.SERPER_API_KEY),
      hasDataforseo: Boolean(
        (data.dataforseoLogin && data.dataforseoPassword) ||
          (process.env.DATAFORSEO_LOGIN && process.env.DATAFORSEO_PASSWORD)
      ),
    });
  } catch {
    return NextResponse.json({ error: "Failed to save settings" }, { status: 400 });
  }
}

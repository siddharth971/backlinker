import { NextResponse } from "next/server";
import { parseBacklinksInput } from "@/lib/csv-parser";
import { runProjectAudit } from "@/lib/audit-runner";
import { prisma } from "@/lib/prisma";
import { extractDomain, extractExternalUrlsFromText } from "@/lib/url-utils";

export async function POST(
  request: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await context.params;
  const project = await prisma.project.findUnique({ where: { id: projectId } });

  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  try {
    const body = (await request.json()) as {
      rawText?: string;
      runAudit?: boolean;
      extractMixedUrls?: boolean;
    };

    const rawText = body.rawText ?? "";
    const parsed = body.extractMixedUrls
      ? {
          items: extractExternalUrlsFromText(rawText, project.domain).map((url) => ({
            sourceUrl: url,
            targetUrl: `https://${project.domain}/`,
            sourceDomain: extractDomain(url),
            expectedAnchor: undefined,
            domainRating: undefined,
          })),
          skipped: 0,
        }
      : parseBacklinksInput(rawText, project.domain);

    const { items, skipped } = parsed;
    if (items.length === 0) {
      return NextResponse.json(
        {
          error:
            "No valid backlink URLs found. Paste one URL per line or upload a CSV with Referring Page URL and Target URL columns.",
        },
        { status: 400 }
      );
    }

    let imported = 0;
    let updated = 0;

    for (const item of items) {
      const existing = await prisma.backlink.findUnique({
        where: {
          projectId_sourceUrl_targetUrl: {
            projectId: project.id,
            sourceUrl: item.sourceUrl,
            targetUrl: item.targetUrl,
          },
        },
      });

      if (existing) {
        await prisma.backlink.update({
          where: { id: existing.id },
          data: {
            expectedAnchor: item.expectedAnchor ?? existing.expectedAnchor,
            domainRating: item.domainRating ?? existing.domainRating,
          },
        });
        updated++;
      } else {
        await prisma.backlink.create({
          data: {
            projectId: project.id,
            sourceUrl: item.sourceUrl,
            targetUrl: item.targetUrl,
            sourceDomain: item.sourceDomain,
            expectedAnchor: item.expectedAnchor,
            domainRating: item.domainRating,
            status: "PENDING",
          },
        });
        imported++;
      }
    }

    let auditRun = null;
    if (body.runAudit) {
      auditRun = await runProjectAudit(project.id, { onlyPending: true });
    }

    return NextResponse.json({
      imported,
      updated,
      skipped,
      auditRun,
    });
  } catch {
    return NextResponse.json({ error: "Failed to parse import data." }, { status: 400 });
  }
}

import { NextResponse } from "next/server";
import Papa from "papaparse";
import { prisma } from "@/lib/prisma";

export async function GET(
  request: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await context.params;
  const { searchParams } = new URL(request.url);
  const format = searchParams.get("format") ?? "csv";

  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const backlinks = await prisma.backlink.findMany({
    where: { projectId },
    orderBy: [{ status: "asc" }, { domainRating: "desc" }],
  });

  if (format === "redirects") {
    const broken = backlinks.filter((b) => b.status === "BROKEN_TARGET");
    const lines = [
      `# Backlinker 301 Redirect Suggestions for ${project.domain}`,
      `# Generated: ${new Date().toISOString()}`,
      "",
      "# --- Nginx rules ---",
      ...broken.map((b) => {
        try {
          const fromPath = new URL(b.targetUrl).pathname;
          const toUrl = b.suggestedRedirectTarget || `https://${project.domain}/`;
          return `rewrite ^${fromPath}$ ${toUrl} permanent;`;
        } catch {
          return `# Invalid URL: ${b.targetUrl}`;
        }
      }),
      "",
      "# --- Apache .htaccess rules ---",
      ...broken.map((b) => {
        try {
          const fromPath = new URL(b.targetUrl).pathname;
          const toUrl = b.suggestedRedirectTarget || `https://${project.domain}/`;
          return `Redirect 301 ${fromPath} ${toUrl}`;
        } catch {
          return `# Invalid URL: ${b.targetUrl}`;
        }
      }),
    ].join("\n");

    return new NextResponse(lines, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition": `attachment; filename="${project.domain}-301-redirects.txt"`,
      },
    });
  }

  const csv = Papa.unparse(
    backlinks.map((b) => ({
      SourceURL: b.sourceUrl,
      TargetURL: b.targetUrl,
      Status: b.status,
      HealthScore: b.healthScore ?? "",
      RelType: b.relType ?? "",
      SourceHTTP: b.sourceHttpStatus ?? "",
      TargetHTTP: b.targetHttpStatus ?? "",
      FoundAnchor: b.foundAnchor ?? "",
      ExpectedAnchor: b.expectedAnchor ?? "",
      DomainRating: b.domainRating ?? "",
      FinalTargetURL: b.finalTargetUrl ?? "",
      IssueSummary: b.issueSummary ?? "",
      SuggestedAction: b.suggestedAction ?? "",
      LastCheckedAt: b.lastCheckedAt?.toISOString() ?? "",
    }))
  );

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${project.domain}-backlink-audit.csv"`,
    },
  });
}

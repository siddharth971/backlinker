import { NextResponse } from "next/server";
import { analyzeTargetUrlForBacklinks } from "@/lib/link-improver";
import { prisma } from "@/lib/prisma";
import { ensureHttpUrl } from "@/lib/url-utils";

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
    const body = (await request.json()) as { targetUrl?: string };
    const normalizedUrl = body.targetUrl ? ensureHttpUrl(body.targetUrl) : null;
    if (!normalizedUrl) {
      return NextResponse.json(
        { error: "Please enter a valid http:// or https:// URL." },
        { status: 400 }
      );
    }

    const [siblingPages, appSettings] = await Promise.all([
      prisma.sitePage.findMany({
        where: { projectId },
        select: { url: true, title: true, keywordsJson: true },
      }),
      prisma.appSetting.findUnique({ where: { id: "default" } }),
    ]);

    const analysis = await analyzeTargetUrlForBacklinks(
      normalizedUrl,
      project.domain,
      {
        siblingPages,
        serperApiKey: appSettings?.serperApiKey,
      }
    );

    const saved = await prisma.linkOptimization.upsert({
      where: {
        projectId_targetUrl: {
          projectId,
          targetUrl: analysis.targetUrl,
        },
      },
      update: {
        httpStatus: analysis.httpStatus,
        title: analysis.title,
        metaDescription: analysis.metaDescription,
        h1: analysis.h1,
        canonicalUrl: analysis.canonicalUrl,
        robotsDirective: analysis.robotsDirective,
        hasSchemaOrg: analysis.hasSchemaOrg,
        wordCount: analysis.wordCount,
        linkabilityScore: analysis.linkabilityScore,
        issuesJson: JSON.stringify(analysis.issues),
        internalBoostersJson: JSON.stringify(analysis.internalBoosters),
        brokenOutboundJson: JSON.stringify(analysis.brokenOutbound),
        outreachPitchesJson: JSON.stringify(analysis.outreachPitches),
        prospectsJson: JSON.stringify(analysis.prospects),
        prospectQueriesJson: JSON.stringify(analysis.prospectQueries),
      },
      create: {
        projectId,
        targetUrl: analysis.targetUrl,
        httpStatus: analysis.httpStatus,
        title: analysis.title,
        metaDescription: analysis.metaDescription,
        h1: analysis.h1,
        canonicalUrl: analysis.canonicalUrl,
        robotsDirective: analysis.robotsDirective,
        hasSchemaOrg: analysis.hasSchemaOrg,
        wordCount: analysis.wordCount,
        linkabilityScore: analysis.linkabilityScore,
        issuesJson: JSON.stringify(analysis.issues),
        internalBoostersJson: JSON.stringify(analysis.internalBoosters),
        brokenOutboundJson: JSON.stringify(analysis.brokenOutbound),
        outreachPitchesJson: JSON.stringify(analysis.outreachPitches),
        prospectsJson: JSON.stringify(analysis.prospects),
        prospectQueriesJson: JSON.stringify(analysis.prospectQueries),
      },
    });

    return NextResponse.json({ optimization: saved });
  } catch {
    return NextResponse.json(
      { error: "Failed to analyze target URL." },
      { status: 400 }
    );
  }
}

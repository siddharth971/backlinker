import * as cheerio from "cheerio";
import { buildOutreachTemplates } from "./outreach";
import {
  extractDomain,
  isSafePublicUrl,
  normalizeComparableUrl,
  suggestParentUrl,
} from "./url-utils";

export type BacklinkStatus =
  | "LIVE"
  | "BROKEN_TARGET"
  | "LINK_REMOVED"
  | "SOURCE_ERROR"
  | "REDIRECTED"
  | "NOFOLLOW_ONLY";

export interface CrawlInput {
  sourceUrl: string;
  targetUrl: string;
  projectDomain: string;
  expectedAnchor?: string | null;
}

export interface CrawlOptions {
  fetchFn?: typeof fetch;
  allowPrivateUrls?: boolean;
  timeoutMs?: number;
}

export interface CrawlResult {
  status: BacklinkStatus;
  sourceHttpStatus: number | null;
  targetHttpStatus: number | null;
  finalTargetUrl: string | null;
  relType: string | null;
  foundAnchor: string | null;
  contextSnippet: string | null;
  healthScore: number;
  issueSummary: string;
  suggestedAction: string;
  suggestedRedirectTarget: string | null;
  outreachSubject: string | null;
  outreachDraft: string | null;
  responseTimeMs: number;
  errorMessage: string | null;
}

interface HttpTraceResult {
  ok: boolean;
  initialStatus: number | null;
  finalStatus: number | null;
  finalUrl: string;
  redirectHops: number;
  contentType: string;
  body: string;
  error: string | null;
}

const USER_AGENT =
  "Mozilla/5.0 (compatible; BacklinkerAuditBot/1.0; +https://backlinker.local)";

async function traceHttpUrl(
  startUrl: string,
  options: {
    fetchFn: typeof fetch;
    allowPrivateUrls: boolean;
    timeoutMs: number;
    readBody: boolean;
  }
): Promise<HttpTraceResult> {
  let currentUrl = startUrl;
  let initialStatus: number | null = null;
  let redirectHops = 0;
  const maxHops = 5;

  for (let hop = 0; hop <= maxHops; hop++) {
    if (!options.allowPrivateUrls && !isSafePublicUrl(currentUrl)) {
      return {
        ok: false,
        initialStatus,
        finalStatus: null,
        finalUrl: currentUrl,
        redirectHops,
        contentType: "",
        body: "",
        error: "Blocked private or non-HTTP URL",
      };
    }

    try {
      const response = await options.fetchFn(currentUrl, {
        method: "GET",
        redirect: "manual",
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
        signal: AbortSignal.timeout(options.timeoutMs),
      });

      if (hop === 0) {
        initialStatus = response.status;
      }

      if (
        response.status >= 300 &&
        response.status < 400 &&
        response.headers.get("location")
      ) {
        const location = response.headers.get("location")!;
        const nextUrl = new URL(location, currentUrl).toString();
        redirectHops++;
        currentUrl = nextUrl;
        continue;
      }

      const contentType = response.headers.get("content-type") ?? "";
      const body =
        options.readBody && (contentType.includes("html") || contentType === "")
          ? await response.text()
          : "";

      return {
        ok: response.status >= 200 && response.status < 400,
        initialStatus,
        finalStatus: response.status,
        finalUrl: currentUrl,
        redirectHops,
        contentType,
        body,
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        initialStatus,
        finalStatus: null,
        finalUrl: currentUrl,
        redirectHops,
        contentType: "",
        body: "",
        error: err instanceof Error ? err.message : "Network request failed",
      };
    }
  }

  return {
    ok: false,
    initialStatus,
    finalStatus: 310,
    finalUrl: currentUrl,
    redirectHops,
    contentType: "",
    body: "",
    error: `Exceeded maximum redirect hops (${maxHops})`,
  };
}

function classifyRelAttribute(
  linkRel: string | undefined,
  pageRobotsContent: string | undefined
): string {
  const tokens = new Set<string>();
  for (const part of (linkRel ?? "").toLowerCase().split(/\s+/)) {
    if (part) tokens.add(part);
  }
  const robotsTokens = (pageRobotsContent ?? "").toLowerCase().split(/[,\s]+/);
  if (robotsTokens.includes("nofollow")) {
    tokens.add("nofollow");
  }

  const restrictions: string[] = [];
  if (tokens.has("nofollow")) restrictions.push("nofollow");
  if (tokens.has("sponsored")) restrictions.push("sponsored");
  if (tokens.has("ugc")) restrictions.push("ugc");

  if (restrictions.length === 0) return "dofollow";
  if (restrictions.length === 1) return restrictions[0]!;
  return restrictions.join("+");
}

function cleanText(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

function extractContext(
  $: cheerio.CheerioAPI,
  el: ReturnType<cheerio.CheerioAPI>
): string | null {
  const container = el.closest("p, li, td, blockquote, div, article, section");
  const raw = cleanText(container.length > 0 ? container.text() : el.parent().text());
  if (!raw) return null;
  return raw.length > 240 ? `${raw.slice(0, 237)}...` : raw;
}

export async function crawlBacklink(
  input: CrawlInput,
  options: CrawlOptions = {}
): Promise<CrawlResult> {
  const startedAt = Date.now();
  const fetchFn = options.fetchFn ?? fetch;
  const allowPrivateUrls = options.allowPrivateUrls ?? false;
  const timeoutMs = options.timeoutMs ?? 10000;

  const sourceTrace = await traceHttpUrl(input.sourceUrl, {
    fetchFn,
    allowPrivateUrls,
    timeoutMs,
    readBody: true,
  });

  if (
    sourceTrace.error ||
    sourceTrace.finalStatus === null ||
    sourceTrace.finalStatus >= 400
  ) {
    const responseTimeMs = Date.now() - startedAt;
    const statusText = sourceTrace.finalStatus
      ? `HTTP ${sourceTrace.finalStatus}`
      : sourceTrace.error ?? "Unreachable";
    return {
      status: "SOURCE_ERROR",
      sourceHttpStatus: sourceTrace.finalStatus,
      targetHttpStatus: null,
      finalTargetUrl: null,
      relType: null,
      foundAnchor: null,
      contextSnippet: null,
      healthScore: 0,
      issueSummary: `Referring page could not be crawled (${statusText}).`,
      suggestedAction:
        "Verify if the referring page is permanently gone (404/410) or temporarily blocking bots. Remove dead links from active monitoring or find an updated URL on the site.",
      suggestedRedirectTarget: null,
      outreachSubject: null,
      outreachDraft: null,
      responseTimeMs,
      errorMessage: sourceTrace.error ?? `Source returned HTTP ${sourceTrace.finalStatus}`,
    };
  }

  const $ = cheerio.load(sourceTrace.body);
  const pageRobots = $('meta[name="robots"]').attr("content");

  const expectedTargetComp = normalizeComparableUrl(input.targetUrl);
  const expectedTargetDomain = extractDomain(input.targetUrl);
  const projectDomain = input.projectDomain.toLowerCase();

  interface MatchedLink {
    href: string;
    relType: string;
    anchor: string;
    context: string | null;
  }

  let exactMatch: MatchedLink | null = null;
  let domainFallbackMatch: MatchedLink | null = null;

  for (const node of $("a[href]").toArray()) {
    const el = $(node);
    const rawHref = el.attr("href")?.trim();
    if (
      !rawHref ||
      rawHref.startsWith("#") ||
      rawHref.startsWith("mailto:") ||
      rawHref.startsWith("tel:") ||
      rawHref.startsWith("javascript:")
    ) {
      continue;
    }

    let resolvedHref: string;
    try {
      resolvedHref = new URL(rawHref, sourceTrace.finalUrl).toString();
    } catch {
      continue;
    }

    const relType = classifyRelAttribute(el.attr("rel"), pageRobots);
    const imgAlt = el.find("img[alt]").first().attr("alt")?.trim();
    const textAnchor = cleanText(el.text());
    const foundAnchor = textAnchor || (imgAlt ? `[Image: ${imgAlt}]` : "[Empty Anchor]");
    const context = extractContext($, el);

    const compHref = normalizeComparableUrl(resolvedHref);
    const linkDomain = extractDomain(resolvedHref);

    if (compHref === expectedTargetComp) {
      if (!exactMatch || (exactMatch.relType !== "dofollow" && relType === "dofollow")) {
        exactMatch = { href: resolvedHref, relType, anchor: foundAnchor, context };
      }
    } else if (
      !domainFallbackMatch &&
      (linkDomain === expectedTargetDomain || linkDomain === projectDomain)
    ) {
      domainFallbackMatch = { href: resolvedHref, relType, anchor: foundAnchor, context };
    }
  }

  const matchedLink: MatchedLink | null = exactMatch ?? domainFallbackMatch;

  // Check target URL status (the URL the link actually points to, or expected target if missing)
  const targetToCheck = matchedLink ? matchedLink.href : input.targetUrl;
  const targetTrace = await traceHttpUrl(targetToCheck, {
    fetchFn,
    allowPrivateUrls,
    timeoutMs,
    readBody: false,
  });

  const responseTimeMs = Date.now() - startedAt;
  const sourceDomain = extractDomain(input.sourceUrl);

  // Case 1: Link not found on referring page
  if (!matchedLink) {
    const outreach = buildOutreachTemplates("LINK_REMOVED", {
      sourceUrl: input.sourceUrl,
      sourceDomain,
      targetUrl: input.targetUrl,
      projectDomain: input.projectDomain,
      expectedAnchor: input.expectedAnchor,
    });

    return {
      status: "LINK_REMOVED",
      sourceHttpStatus: sourceTrace.finalStatus,
      targetHttpStatus: targetTrace.finalStatus,
      finalTargetUrl: targetTrace.finalUrl,
      relType: null,
      foundAnchor: null,
      contextSnippet: null,
      healthScore: 10,
      issueSummary: `Backlink to ${input.projectDomain} was not found on the referring page.`,
      suggestedAction:
        "Reach out to the author/editor to ask why the citation was removed and offer an updated link.",
      suggestedRedirectTarget: null,
      outreachSubject: outreach.subject,
      outreachDraft: outreach.draft,
      responseTimeMs,
      errorMessage: null,
    };
  }

  const matched = matchedLink as {
    href: string;
    relType: string;
    anchor: string;
    context: string | null;
  };

  // Case 2: Target page is broken (4xx / 5xx / unreachable)
  if (
    targetTrace.error ||
    targetTrace.finalStatus === null ||
    targetTrace.finalStatus >= 400
  ) {
    const suggestedRedirectTarget = suggestParentUrl(matched.href, input.projectDomain);
    const outreach = buildOutreachTemplates("BROKEN_TARGET", {
      sourceUrl: input.sourceUrl,
      sourceDomain,
      targetUrl: matched.href,
      projectDomain: input.projectDomain,
      foundAnchor: matched.anchor,
      targetHttpStatus: targetTrace.finalStatus,
      suggestedRedirectTarget,
    });

    return {
      status: "BROKEN_TARGET",
      sourceHttpStatus: sourceTrace.finalStatus,
      targetHttpStatus: targetTrace.finalStatus,
      finalTargetUrl: targetTrace.finalUrl,
      relType: matched.relType,
      foundAnchor: matched.anchor,
      contextSnippet: matched.context,
      healthScore: 15,
      issueSummary: `Referring page links to ${matched.href}, which returns ${
        targetTrace.finalStatus ? `HTTP ${targetTrace.finalStatus}` : "an error"
      }. Link equity is being lost!`,
      suggestedAction: `Add a 301 redirect from ${matched.href} to ${suggestedRedirectTarget} (or restore the page) immediately.`,
      suggestedRedirectTarget,
      outreachSubject: outreach.subject,
      outreachDraft: outreach.draft,
      responseTimeMs,
      errorMessage: targetTrace.error,
    };
  }

  // Case 3: Target URL redirects (301/302 hop)
  if (targetTrace.redirectHops > 0) {
    const outreach = buildOutreachTemplates("REDIRECTED", {
      sourceUrl: input.sourceUrl,
      sourceDomain,
      targetUrl: matched.href,
      projectDomain: input.projectDomain,
      foundAnchor: matched.anchor,
      finalTargetUrl: targetTrace.finalUrl,
    });

    const isNofollow = matched.relType !== "dofollow";
    const score = Math.max(40, 85 - targetTrace.redirectHops * 10 - (isNofollow ? 25 : 0));

    return {
      status: "REDIRECTED",
      sourceHttpStatus: sourceTrace.finalStatus,
      targetHttpStatus: targetTrace.initialStatus ?? targetTrace.finalStatus,
      finalTargetUrl: targetTrace.finalUrl,
      relType: matched.relType,
      foundAnchor: matched.anchor,
      contextSnippet: matched.context,
      healthScore: score,
      issueSummary: `Backlink passes through ${targetTrace.redirectHops} redirect hop(s) before reaching ${targetTrace.finalUrl}${
        isNofollow ? ` and is marked ${matched.relType}` : ""
      }.`,
      suggestedAction:
        targetTrace.redirectHops > 1
          ? "Flatten the redirect chain to a single 301 hop and optionally ask the publisher to update to the final URL."
          : "Optionally ask the publisher to point directly to the canonical destination URL.",
      suggestedRedirectTarget: null,
      outreachSubject: outreach.subject,
      outreachDraft: outreach.draft,
      responseTimeMs,
      errorMessage: null,
    };
  }

  // Case 4: Live link, but marked nofollow/sponsored/ugc
  if (matched.relType !== "dofollow") {
    const outreach = buildOutreachTemplates("NOFOLLOW_ONLY", {
      sourceUrl: input.sourceUrl,
      sourceDomain,
      targetUrl: matched.href,
      projectDomain: input.projectDomain,
      foundAnchor: matched.anchor,
      relType: matched.relType,
    });

    return {
      status: "NOFOLLOW_ONLY",
      sourceHttpStatus: sourceTrace.finalStatus,
      targetHttpStatus: targetTrace.finalStatus,
      finalTargetUrl: targetTrace.finalUrl,
      relType: matched.relType,
      foundAnchor: matched.anchor,
      contextSnippet: matched.context,
      healthScore: 65,
      issueSummary: `Link is live (HTTP ${targetTrace.finalStatus}) with anchor "${matched.anchor}", but carries rel="${matched.relType}".`,
      suggestedAction:
        "If this is an organic editorial citation rather than a paid/UGC link, politely request removing the nofollow attribute.",
      suggestedRedirectTarget: null,
      outreachSubject: outreach.subject,
      outreachDraft: outreach.draft,
      responseTimeMs,
      errorMessage: null,
    };
  }

  // Case 5: Healthy LIVE dofollow link!
  const anchorMismatch =
    input.expectedAnchor &&
    matched.anchor.toLowerCase() !== input.expectedAnchor.trim().toLowerCase();
  const domainOnlyMatch = !exactMatch && Boolean(domainFallbackMatch);
  let healthScore = 100;
  const notes: string[] = [];

  if (domainOnlyMatch) {
    healthScore -= 10;
    notes.push(`Links to ${matched.href} instead of expected ${input.targetUrl}`);
  }
  if (anchorMismatch) {
    healthScore -= 5;
    notes.push(`Anchor changed from "${input.expectedAnchor}" to "${matched.anchor}"`);
  }

  return {
    status: "LIVE",
    sourceHttpStatus: sourceTrace.finalStatus,
    targetHttpStatus: targetTrace.finalStatus,
    finalTargetUrl: targetTrace.finalUrl,
    relType: matched.relType,
    foundAnchor: matched.anchor,
    contextSnippet: matched.context,
    healthScore,
    issueSummary:
      notes.length > 0
        ? `Live dofollow backlink (${notes.join("; ")}).`
        : `Healthy dofollow backlink passing full equity to ${matched.href}.`,
    suggestedAction:
      notes.length > 0
        ? "Link is live and dofollow; review whether the updated target URL or anchor aligns with your target keywords."
        : "No action needed. Keep monitoring periodically for link drift.",
    suggestedRedirectTarget: null,
    outreachSubject: null,
    outreachDraft: null,
    responseTimeMs,
    errorMessage: null,
  };
}

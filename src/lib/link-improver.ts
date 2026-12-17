import * as cheerio from "cheerio";
import {
  extractDomain,
  isSafePublicUrl,
  normalizeComparableUrl,
} from "./url-utils";

export interface LinkIssue {
  severity: "high" | "medium" | "low";
  title: string;
  fix: string;
}

export interface InternalBooster {
  sourceUrl: string;
  title: string;
  overlapKeywords: string[];
  alreadyLinks: boolean;
  suggestedAnchor: string;
}

export interface BrokenOutboundLink {
  url: string;
  anchor: string;
  status: number | null;
}

export interface OutreachPitch {
  angle: string;
  subject: string;
  body: string;
}

export interface LinkProspect {
  url: string;
  title: string;
  snippet: string;
  sourceDomain: string;
}

export interface TargetLinkImprovement {
  targetUrl: string;
  httpStatus: number | null;
  title: string | null;
  metaDescription: string | null;
  h1: string | null;
  canonicalUrl: string | null;
  robotsDirective: string | null;
  hasSchemaOrg: boolean;
  wordCount: number;
  linkabilityScore: number;
  issues: LinkIssue[];
  internalBoosters: InternalBooster[];
  brokenOutbound: BrokenOutboundLink[];
  outreachPitches: OutreachPitch[];
  prospects: LinkProspect[];
  prospectQueries: Array<{ label: string; query: string }>;
}

export interface SiblingPageInput {
  url: string;
  title: string | null;
  keywordsJson: string | null;
}

export interface ImproveLinkOptions {
  fetchFn?: typeof fetch;
  allowPrivateUrls?: boolean;
  timeoutMs?: number;
  serperApiKey?: string | null;
  siblingPages?: SiblingPageInput[];
}

const BOT_UA =
  "Mozilla/5.0 (compatible; BacklinkerImproverBot/1.0; +https://backlinker.local)";

const STOPWORDS = new Set([
  "the", "and", "for", "that", "with", "this", "from", "your", "have", "are",
  "was", "were", "will", "can", "you", "not", "but", "all", "about", "more",
  "how", "what", "when", "where", "which", "who", "into", "than", "then",
  "them", "they", "their", "our", "out", "use", "using", "used", "also",
  "page", "pages", "home", "site", "web", "website", "best", "top", "most",
  "some", "shop", "set", "view", "cart", "buy", "add", "menu", "links",
  "privacy", "terms", "contact", "copyright", "login", "account", "search",
]);

function extractKeywords(
  title: string | null,
  h1: string | null,
  headings: string[],
  bodyText: string
): string[] {
  const scores = new Map<string, number>();
  function add(text: string | null, weight: number) {
    if (!text) return;
    const words = text
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !STOPWORDS.has(w) && !/^\d+$/.test(w));
    for (const w of words) {
      scores.set(w, (scores.get(w) ?? 0) + weight);
    }
  }
  add(title, 5);
  add(h1, 4);
  for (const h of headings) add(h, 2);
  add(bodyText.slice(0, 5000), 1);

  return Array.from(scores.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([w]) => w);
}

async function safeFetch(
  url: string,
  opts: { fetchFn: typeof fetch; allowPrivateUrls: boolean; timeoutMs: number }
): Promise<Response | null> {
  if (!opts.allowPrivateUrls && !isSafePublicUrl(url)) return null;
  try {
    return await opts.fetchFn(url, {
      method: "GET",
      redirect: "follow",
      headers: { "User-Agent": BOT_UA },
      signal: AbortSignal.timeout(opts.timeoutMs),
    });
  } catch {
    return null;
  }
}

function parseKeywordsJson(json: string | null): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export async function analyzeTargetUrlForBacklinks(
  targetUrl: string,
  projectDomain: string,
  options: ImproveLinkOptions = {}
): Promise<TargetLinkImprovement> {
  const fetchFn = options.fetchFn ?? fetch;
  const allowPrivateUrls = options.allowPrivateUrls ?? false;
  const timeoutMs = options.timeoutMs ?? 10000;
  const siblingPages = options.siblingPages ?? [];

  const res = await safeFetch(targetUrl, {
    fetchFn,
    allowPrivateUrls,
    timeoutMs,
  });

  if (!res) {
    return {
      targetUrl,
      httpStatus: null,
      title: null,
      metaDescription: null,
      h1: null,
      canonicalUrl: null,
      robotsDirective: null,
      hasSchemaOrg: false,
      wordCount: 0,
      linkabilityScore: 0,
      issues: [
        {
          severity: "high",
          title: "Target URL could not be reached",
          fix: "Verify the URL is publicly accessible over HTTP/HTTPS before pitching backlinks.",
        },
      ],
      internalBoosters: [],
      brokenOutbound: [],
      outreachPitches: [],
      prospects: [],
      prospectQueries: [],
    };
  }

  const html = await res.text();
  const $ = cheerio.load(html);

  const title =
    $("title").first().text().replace(/\s+/g, " ").trim() ||
    $('meta[property="og:title"]').attr("content")?.trim() ||
    null;
  const metaDescription =
    $('meta[name="description"]').attr("content")?.trim() ||
    $('meta[property="og:description"]').attr("content")?.trim() ||
    null;
  const h1 = $("h1").first().text().replace(/\s+/g, " ").trim() || null;
  const canonicalUrl = $('link[rel="canonical"]').attr("href")?.trim() || null;
  const robotsDirective = $('meta[name="robots"]').attr("content")?.trim() || null;
  const hasSchemaOrg = $('script[type="application/ld+json"]').length > 0;

  const headings = $("h2, h3")
    .toArray()
    .map((el) => $(el).text().replace(/\s+/g, " ").trim())
    .filter((t) => t.length > 2 && t.length < 140)
    .slice(0, 10);

  // Collect up to 8 unique external outbound links to check for 404s
  const targetDomain = extractDomain(targetUrl);
  const externalCandidates: Array<{ url: string; anchor: string }> = [];
  const seenExt = new Set<string>();

  for (const node of $("a[href]").toArray()) {
    const href = $(node).attr("href")?.trim();
    if (!href || !/^https?:\/\//i.test(href)) continue;
    const host = extractDomain(href);
    if (host === targetDomain || host === projectDomain) continue;
    if (seenExt.has(href)) continue;
    seenExt.add(href);
    externalCandidates.push({
      url: href,
      anchor: $(node).text().replace(/\s+/g, " ").trim() || href,
    });
    if (externalCandidates.length >= 8) break;
  }

  // Extract main text after removing chrome
  const $clean = cheerio.load(html);
  $clean("script, style, noscript, svg, nav, footer, header").remove();
  const bodyText = $clean("main, article, body")
    .first()
    .text()
    .replace(/\s+/g, " ")
    .trim();
  const wordCount = bodyText ? bodyText.split(/\s+/).filter(Boolean).length : 0;
  const keywords = extractKeywords(title, h1, headings, bodyText);

  // Check outbound links in parallel
  const brokenOutbound: BrokenOutboundLink[] = [];
  await Promise.all(
    externalCandidates.map(async (ext) => {
      const extRes = await safeFetch(ext.url, {
        fetchFn,
        allowPrivateUrls,
        timeoutMs: 6000,
      });
      if (!extRes || extRes.status >= 400) {
        brokenOutbound.push({
          url: ext.url,
          anchor: ext.anchor,
          status: extRes?.status ?? null,
        });
      }
    })
  );

  // Score linkability & generate concrete fixes
  let score = 100;
  const issues: LinkIssue[] = [];

  if (res.status >= 400) {
    score -= 60;
    issues.push({
      severity: "high",
      title: `Target page returns HTTP ${res.status}`,
      fix: "Restore this page to HTTP 200 OK or 301-redirect it before building or reclaiming backlinks.",
    });
  }

  if (robotsDirective && /noindex|nofollow/i.test(robotsDirective)) {
    score -= 40;
    issues.push({
      severity: "high",
      title: `Restrictive robots meta directive (${robotsDirective})`,
      fix: "Remove noindex/nofollow so search engines index this page and pass link equity.",
    });
  }

  if (!canonicalUrl) {
    score -= 10;
    issues.push({
      severity: "medium",
      title: "Missing canonical tag",
      fix: `Add <link rel="canonical" href="${targetUrl}" /> so backlinks to UTM/parameter variants consolidate cleanly.`,
    });
  } else if (normalizeComparableUrl(canonicalUrl) !== normalizeComparableUrl(targetUrl)) {
    score -= 12;
    issues.push({
      severity: "medium",
      title: `Canonical points to a different URL (${canonicalUrl})`,
      fix: "Point outreach and backlinks directly to the canonical URL to avoid diluting link equity.",
    });
  }

  if (!title || !metaDescription) {
    score -= 10;
    issues.push({
      severity: "medium",
      title: !title ? "Missing <title> tag" : "Missing meta description",
      fix: "Add a clear, compelling title and meta description so publishers immediately understand why to cite this page.",
    });
  }

  if (!h1) {
    score -= 8;
    issues.push({
      severity: "low",
      title: "Missing primary <h1> heading",
      fix: "Add a descriptive <h1> matching the primary anchor text you want backlinks to use.",
    });
  }

  if (wordCount < 450) {
    score -= 18;
    issues.push({
      severity: "high",
      title: `Thin content (${wordCount} words)`,
      fix: "Expand to 800+ words with original examples, statistics, or a step-by-step framework—pages under 500 words rarely earn natural editorial links.",
    });
  } else if (wordCount < 850) {
    score -= 6;
    issues.push({
      severity: "low",
      title: `Moderate content depth (${wordCount} words)`,
      fix: "Add a benchmark table, checklist, or FAQ section to increase editorial citation appeal.",
    });
  }

  if (!hasSchemaOrg) {
    score -= 6;
    issues.push({
      severity: "low",
      title: "No JSON-LD structured data detected",
      fix: "Add Article, FAQPage, or Product JSON-LD schema to boost SERP visibility and organic link discovery.",
    });
  }

  if (brokenOutbound.length > 0) {
    score -= 10;
    issues.push({
      severity: "medium",
      title: `${brokenOutbound.length} broken outbound link(s) on this page`,
      fix: "Replace or remove dead outbound references—pages with broken links look unmaintained to linking editors.",
    });
  }

  // Check Internal Link Boosters across sibling SitePages
  const targetComp = normalizeComparableUrl(targetUrl);
  const scoredSiblings = siblingPages
    .filter((s) => normalizeComparableUrl(s.url) !== targetComp)
    .map((s) => {
      const sibKeywords = parseKeywordsJson(s.keywordsJson);
      const overlap = keywords.filter(
        (k) =>
          sibKeywords.includes(k) ||
          (s.title ?? "").toLowerCase().includes(k)
      );
      return { page: s, overlap };
    })
    .sort((a, b) => b.overlap.length - a.overlap.length)
    .slice(0, 5);

  const internalBoosters: InternalBooster[] = [];
  await Promise.all(
    scoredSiblings.map(async ({ page, overlap }) => {
      const sibRes = await safeFetch(page.url, {
        fetchFn,
        allowPrivateUrls,
        timeoutMs: 6000,
      });
      let alreadyLinks = false;
      if (sibRes && sibRes.ok) {
        const sibHtml = await sibRes.text();
        const $sib = cheerio.load(sibHtml);
        for (const el of $sib("a[href]").toArray()) {
          const rawHref = $sib(el).attr("href")?.trim();
          if (!rawHref) continue;
          try {
            const resolved = new URL(rawHref, page.url).toString();
            if (normalizeComparableUrl(resolved) === targetComp) {
              alreadyLinks = true;
              break;
            }
          } catch {
            // ignore
          }
        }
      }
      const anchorSuggestion =
        h1 || title?.split("|")[0]?.trim() || keywords.slice(0, 3).join(" ") || projectDomain;

      internalBoosters.push({
        sourceUrl: page.url,
        title: page.title || page.url,
        overlapKeywords: overlap,
        alreadyLinks,
        suggestedAnchor: anchorSuggestion,
      });
    })
  );

  // Build outreach pitches & prospect queries
  const topicPhrase = keywords.slice(0, 3).join(" ") || projectDomain;
  const pageTitleLabel = h1 || title || targetUrl;

  const outreachPitches: OutreachPitch[] = [
    {
      angle: "Resource Page Inclusion",
      subject: `Resource suggestion for your ${topicPhrase} guide`,
      body: `Hi [Name],

I was reading your resource list on ${topicPhrase} and noticed you link to helpful guides in this space.

We recently published "${pageTitleLabel}" (${targetUrl}), which covers ${keywords.slice(0, 4).join(", ") || topicPhrase} in detail (${wordCount} words).

If you're updating your page soon, it might be a useful addition for your readers.

Best,
[Your Name]`,
    },
    {
      angle: "Broken Link Replacement",
      subject: `Quick broken link heads-up + updated resource`,
      body: `Hi [Name],

While researching ${topicPhrase}, I noticed one of the outbound references on your page is returning a 404 error.

If you're looking for an active, up-to-date replacement covering ${keywords.slice(0, 3).join(", ") || topicPhrase}, feel free to reference our guide here:
${targetUrl}

Hope that helps keep your page clean!
Best,
[Your Name]`,
    },
    {
      angle: "Expert Roundup / Citation Pitch",
      subject: `Contribution for your ${topicPhrase} article`,
      body: `Hi [Name],

Loved your breakdown of ${topicPhrase}. We put together an in-depth breakdown on "${pageTitleLabel}" (${targetUrl}) with practical takeaways on ${keywords.slice(0, 3).join(", ") || topicPhrase}.

Would you be open to including it as a reference for readers who want to dive deeper?

Best,
[Your Name]`,
    },
  ];

  const kw1 = keywords[0] ?? projectDomain;
  const kw2 = keywords[1] ?? "";
  const baseTopic = [kw1, kw2].filter(Boolean).join(" ");

  const prospectQueries = [
    { label: "Resource Pages", query: `${baseTopic} resources` },
    { label: "Useful Links / Guides", query: `${baseTopic} guide useful links` },
    { label: "Best Lists & Roundups", query: `best ${baseTopic}` },
  ];

  // Fetch live link-building prospects via Serper if API key is configured
  const prospects: LinkProspect[] = [];
  const serperKey = options.serperApiKey?.trim() || process.env.SERPER_API_KEY?.trim();
  if (serperKey && baseTopic) {
    try {
      const serperRes = await fetchFn("https://google.serper.dev/search", {
        method: "POST",
        headers: {
          "X-API-KEY": serperKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ q: `${baseTopic} resources` }),
        signal: AbortSignal.timeout(8000),
      });
      if (serperRes.ok) {
        const serperData = (await serperRes.json()) as {
          organic?: Array<{ link?: string; title?: string; snippet?: string }>;
        };
        for (const item of serperData.organic ?? []) {
          if (!item.link) continue;
          const host = extractDomain(item.link);
          if (
            host === projectDomain ||
            host === targetDomain ||
            host.startsWith("google.")
          ) {
            continue;
          }
          prospects.push({
            url: item.link,
            title: item.title || item.link,
            snippet: item.snippet || "",
            sourceDomain: host,
          });
          if (prospects.length >= 8) break;
        }
      }
    } catch {
      // Non-fatal if Serper times out
    }
  }

  return {
    targetUrl,
    httpStatus: res.status,
    title,
    metaDescription,
    h1,
    canonicalUrl,
    robotsDirective,
    hasSchemaOrg,
    wordCount,
    linkabilityScore: Math.max(0, Math.min(100, score)),
    issues,
    internalBoosters: internalBoosters.sort(
      (a, b) => Number(a.alreadyLinks) - Number(b.alreadyLinks)
    ),
    brokenOutbound,
    outreachPitches,
    prospects,
    prospectQueries,
  };
}

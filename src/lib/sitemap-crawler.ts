import * as cheerio from "cheerio";
import { extractDomain, isSafePublicUrl } from "./url-utils";

export interface SitemapCrawlerOptions {
  fetchFn?: typeof fetch;
  allowPrivateUrls?: boolean;
  maxPages?: number;
  timeoutMs?: number;
}

export interface DiscoveredPageEntry {
  url: string;
  sitemapSource: string;
}

export interface PageContentDetail {
  url: string;
  sitemapSource: string;
  httpStatus: number | null;
  title: string | null;
  metaDescription: string | null;
  h1: string | null;
  headings: string[];
  keywords: string[];
  contentSummary: string | null;
  wordCount: number;
  internalLinksCount: number;
  externalLinksCount: number;
  linkableAngle: string;
}

const USER_AGENT =
  "Mozilla/5.0 (compatible; BacklinkerSitemapBot/1.0; +https://backlinker.local)";

const ASSET_EXT_RE =
  /\.(png|jpe?g|gif|webp|svg|ico|css|js|mjs|woff2?|ttf|eot|pdf|zip|mp4|mp3|xml|json)$/i;

const STOPWORDS = new Set([
  "the", "and", "for", "that", "with", "this", "from", "your", "have", "are",
  "was", "were", "will", "can", "you", "not", "but", "all", "about", "more",
  "how", "what", "when", "where", "which", "who", "into", "than", "then",
  "them", "they", "their", "our", "out", "use", "using", "used", "also",
  "one", "two", "has", "had", "its", "it's", "you're", "page", "home",
  "site", "web", "website", "click", "read", "learn", "get", "see", "new",
  "best", "top", "most", "some", "such", "only", "very", "just", "over",
  "make", "like", "any", "each", "other", "here", "there", "been", "being",
]);

async function safeFetchText(
  url: string,
  options: { fetchFn: typeof fetch; allowPrivateUrls: boolean; timeoutMs: number }
): Promise<{ status: number; finalUrl: string; text: string; contentType: string } | null> {
  if (!options.allowPrivateUrls && !isSafePublicUrl(url)) {
    return null;
  }
  try {
    const res = await options.fetchFn(url, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/html,application/xml,text/xml,text/plain,*/*;q=0.8",
      },
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    const contentType = res.headers.get("content-type") ?? "";
    const text = await res.text();
    return { status: res.status, finalUrl: res.url || url, text, contentType };
  } catch {
    return null;
  }
}

function sameSite(urlStr: string, rootDomain: string): boolean {
  const host = extractDomain(urlStr);
  return host === rootDomain || host.endsWith(`.${rootDomain}`);
}

export async function discoverSitemapPages(
  domain: string,
  options: SitemapCrawlerOptions = {}
): Promise<{ sitemapUrl: string | null; entries: DiscoveredPageEntry[] }> {
  const fetchFn = options.fetchFn ?? fetch;
  const allowPrivateUrls = options.allowPrivateUrls ?? false;
  const maxPages = options.maxPages ?? 25;
  const timeoutMs = options.timeoutMs ?? 10000;

  const candidateSitemaps = new Set<string>();

  // 1. Check robots.txt for Sitemap directives
  for (const base of [`https://${domain}`, `https://www.${domain}`]) {
    const robots = await safeFetchText(`${base}/robots.txt`, {
      fetchFn,
      allowPrivateUrls,
      timeoutMs,
    });
    if (robots && robots.status >= 200 && robots.status < 400) {
      for (const line of robots.text.split(/\r?\n/)) {
        const match = line.match(/^\s*sitemap:\s*(\S+)/i);
        if (match?.[1]) {
          candidateSitemaps.add(match[1].trim());
        }
      }
      break;
    }
  }

  // 2. Add standard sitemap fallback locations
  candidateSitemaps.add(`https://${domain}/sitemap.xml`);
  candidateSitemaps.add(`https://${domain}/sitemap_index.xml`);
  candidateSitemaps.add(`https://${domain}/wp-sitemap.xml`);

  const visitedSitemaps = new Set<string>();
  const collected = new Map<string, DiscoveredPageEntry>();
  let primarySitemapUrl: string | null = null;

  async function parseXmlSitemap(sitemapUrl: string, depth: number) {
    if (
      depth > 2 ||
      visitedSitemaps.has(sitemapUrl) ||
      collected.size >= maxPages
    ) {
      return;
    }
    visitedSitemaps.add(sitemapUrl);

    const res = await safeFetchText(sitemapUrl, {
      fetchFn,
      allowPrivateUrls,
      timeoutMs,
    });
    if (!res || res.status >= 400 || !res.text.includes("<")) {
      return;
    }

    const $ = cheerio.load(res.text, { xmlMode: true });
    const childSitemaps = $("sitemap > loc")
      .toArray()
      .map((el) => $(el).text().trim())
      .filter(Boolean);

    const pageLocs = $("url > loc")
      .toArray()
      .map((el) => $(el).text().trim())
      .filter(Boolean);

    if ((childSitemaps.length > 0 || pageLocs.length > 0) && !primarySitemapUrl) {
      primarySitemapUrl = sitemapUrl;
    }

    for (const loc of pageLocs) {
      if (collected.size >= maxPages) break;
      if (sameSite(loc, domain) && !ASSET_EXT_RE.test(loc) && !collected.has(loc)) {
        collected.set(loc, { url: loc, sitemapSource: sitemapUrl });
      }
    }

    for (const child of childSitemaps.slice(0, 5)) {
      if (collected.size >= maxPages) break;
      await parseXmlSitemap(child, depth + 1);
    }
  }

  for (const candidate of candidateSitemaps) {
    if (collected.size >= maxPages) break;
    await parseXmlSitemap(candidate, 0);
    if (collected.size > 0) break;
  }

  // 3. Fallback: crawl homepage internal links if no XML sitemap was found
  if (collected.size === 0) {
    const homeUrl = `https://${domain}/`;
    const home = await safeFetchText(homeUrl, {
      fetchFn,
      allowPrivateUrls,
      timeoutMs,
    });
    if (home && home.status < 400) {
      const finalHome = home.finalUrl || homeUrl;
      collected.set(finalHome, { url: finalHome, sitemapSource: "homepage-crawl" });

      const $ = cheerio.load(home.text);
      for (const node of $("a[href]").toArray()) {
        if (collected.size >= maxPages) break;
        const rawHref = $(node).attr("href")?.trim();
        if (
          !rawHref ||
          rawHref.startsWith("#") ||
          rawHref.startsWith("mailto:") ||
          rawHref.startsWith("tel:") ||
          rawHref.startsWith("javascript:")
        ) {
          continue;
        }
        try {
          const resolved = new URL(rawHref, finalHome);
          resolved.hash = "";
          const normalized = resolved.toString();
          if (
            (resolved.protocol === "http:" || resolved.protocol === "https:") &&
            sameSite(normalized, domain) &&
            !ASSET_EXT_RE.test(resolved.pathname) &&
            !collected.has(normalized)
          ) {
            collected.set(normalized, {
              url: normalized,
              sitemapSource: "homepage-crawl",
            });
          }
        } catch {
          // ignore malformed href
        }
      }
    }
  }

  return {
    sitemapUrl: primarySitemapUrl,
    entries: Array.from(collected.values()),
  };
}

function extractTopKeywords(
  title: string | null,
  h1: string | null,
  headings: string[],
  bodyText: string
): string[] {
  const scores = new Map<string, number>();

  function addTokens(text: string | null, weight: number) {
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

  addTokens(title, 5);
  addTokens(h1, 4);
  for (const h of headings) addTokens(h, 2);
  addTokens(bodyText.slice(0, 6000), 1);

  return Array.from(scores.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([word]) => word);
}

function buildLinkableAngle(params: {
  title: string | null;
  wordCount: number;
  keywords: string[];
  headings: string[];
}): string {
  const titleLower = (params.title ?? "").toLowerCase();
  const topic = params.keywords.slice(0, 3).join(", ") || "your niche";

  if (/stat|study|benchmark|report|data|research|survey/.test(titleLower)) {
    return `Original data/research asset around ${topic}. High linkability—pitch journalists & bloggers citing stats.`;
  }
  if (/guide|tutorial|how to|checklist|complete|ultimate/.test(titleLower)) {
    return `Educational resource (${params.wordCount} words) on ${topic}. Ideal for resource pages & broken-link replacement.`;
  }
  if (/tool|calculator|template|generator|free/.test(titleLower)) {
    return `Interactive/utility asset for ${topic}. Strong candidate for "best tools" roundups.`;
  }
  if (params.wordCount >= 1000) {
    return `In-depth content (${params.wordCount} words, ${params.headings.length} sections) covering ${topic}. Pitch as a detailed reference.`;
  }
  if (params.wordCount > 0 && params.wordCount < 300) {
    return `Thin page (${params.wordCount} words). Expanding with examples or original data around ${topic} will make it more link-worthy.`;
  }
  return `Target keywords: ${topic}. Add unique stats or visual takeaways to strengthen backlink outreach.`;
}

export async function extractPageContentDetails(
  entry: DiscoveredPageEntry,
  domain: string,
  options: SitemapCrawlerOptions = {}
): Promise<PageContentDetail> {
  const fetchFn = options.fetchFn ?? fetch;
  const allowPrivateUrls = options.allowPrivateUrls ?? false;
  const timeoutMs = options.timeoutMs ?? 10000;

  const res = await safeFetchText(entry.url, {
    fetchFn,
    allowPrivateUrls,
    timeoutMs,
  });

  if (!res) {
    return {
      url: entry.url,
      sitemapSource: entry.sitemapSource,
      httpStatus: null,
      title: null,
      metaDescription: null,
      h1: null,
      headings: [],
      keywords: [],
      contentSummary: "Failed to fetch page content.",
      wordCount: 0,
      internalLinksCount: 0,
      externalLinksCount: 0,
      linkableAngle: "Verify URL accessibility before building backlinks to this page.",
    };
  }

  const $ = cheerio.load(res.text);
  const title =
    $("title").first().text().replace(/\s+/g, " ").trim() ||
    $('meta[property="og:title"]').attr("content")?.trim() ||
    null;
  const metaDescription =
    $('meta[name="description"]').attr("content")?.trim() ||
    $('meta[property="og:description"]').attr("content")?.trim() ||
    null;
  const h1 = $("h1").first().text().replace(/\s+/g, " ").trim() || null;

  const headings = $("h2, h3")
    .toArray()
    .map((el) => $(el).text().replace(/\s+/g, " ").trim())
    .filter((t) => t.length > 2 && t.length < 140)
    .slice(0, 8);

  let internalLinksCount = 0;
  let externalLinksCount = 0;
  for (const node of $("a[href]").toArray()) {
    const href = $(node).attr("href")?.trim();
    if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("javascript:")) {
      continue;
    }
    try {
      const resolved = new URL(href, entry.url);
      if (sameSite(resolved.toString(), domain)) {
        internalLinksCount++;
      } else if (resolved.protocol === "http:" || resolved.protocol === "https:") {
        externalLinksCount++;
      }
    } catch {
      // ignore
    }
  }

  // Remove chrome/boilerplate before extracting main content text
  $("script, style, noscript, svg, nav, footer, header").remove();
  const bodyText = $("main, article, body")
    .first()
    .text()
    .replace(/\s+/g, " ")
    .trim();

  const words = bodyText ? bodyText.split(/\s+/).filter(Boolean) : [];
  const wordCount = words.length;
  const contentSummary = bodyText
    ? bodyText.length > 320
      ? `${bodyText.slice(0, 317)}...`
      : bodyText
    : metaDescription;

  const keywords = extractTopKeywords(title, h1, headings, bodyText);
  const linkableAngle = buildLinkableAngle({
    title,
    wordCount,
    keywords,
    headings,
  });

  return {
    url: entry.url,
    sitemapSource: entry.sitemapSource,
    httpStatus: res.status,
    title,
    metaDescription,
    h1,
    headings,
    keywords,
    contentSummary,
    wordCount,
    internalLinksCount,
    externalLinksCount,
    linkableAngle,
  };
}

export async function exploreSiteFromSitemap(
  domain: string,
  options: SitemapCrawlerOptions = {}
): Promise<{ sitemapUrl: string | null; pages: PageContentDetail[] }> {
  const { sitemapUrl, entries } = await discoverSitemapUrlsSafe(domain, options);
  const results: PageContentDetail[] = new Array(entries.length);
  const concurrency = 4;
  let cursor = 0;

  async function worker() {
    while (cursor < entries.length) {
      const idx = cursor++;
      const entry = entries[idx];
      if (!entry) continue;
      results[idx] = await extractPageContentDetails(entry, domain, options);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, entries.length) }, () => worker())
  );

  return { sitemapUrl, pages: results.filter(Boolean) };
}

async function discoverSitemapUrlsSafe(
  domain: string,
  options: SitemapCrawlerOptions
) {
  return discoverSitemapPages(domain, options);
}

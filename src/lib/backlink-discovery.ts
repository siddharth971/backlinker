import { ensureHttpUrl, extractDomain } from "./url-utils";

export interface DiscoveredBacklink {
  sourceUrl: string;
  targetUrl: string;
  sourceDomain: string;
  expectedAnchor?: string;
  discoverySource: string;
}

export interface DiscoveryOptions {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  knownPageUrls?: string[];
}

export interface DiscoveryReport {
  backlinks: DiscoveredBacklink[];
  sourceStats: Array<{ source: string; count: number; ok: boolean }>;
}

const BOT_UA = "BacklinkerAuditTool/1.0 (+https://github.com/backlinker)";

function matchesDomain(urlStr: string, rootDomain: string): boolean {
  const host = extractDomain(urlStr);
  return host === rootDomain || host.endsWith(`.${rootDomain}`);
}

function matchBestKnownTarget(
  candidateText: string,
  domain: string,
  knownPageUrls: string[]
): string {
  const lower = candidateText.toLowerCase();
  for (const pageUrl of knownPageUrls) {
    try {
      const parsed = new URL(pageUrl);
      if (parsed.pathname !== "/" && lower.includes(parsed.pathname.toLowerCase())) {
        return pageUrl;
      }
    } catch {
      // ignore
    }
  }
  return `https://${domain}/`;
}

async function discoverFromWikipedia(
  domain: string,
  fetchFn: typeof fetch,
  timeoutMs: number
): Promise<{ items: DiscoveredBacklink[]; ok: boolean }> {
  try {
    const endpoint = `https://en.wikipedia.org/w/api.php?action=query&list=exturlusage&euquery=${encodeURIComponent(
      domain
    )}&eulimit=40&format=json`;
    const res = await fetchFn(endpoint, {
      headers: { "User-Agent": BOT_UA },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { items: [], ok: false };

    const data = (await res.json()) as {
      query?: {
        exturlusage?: Array<{ title?: string; url?: string }>;
      };
    };

    const rows = data.query?.exturlusage ?? [];
    const items: DiscoveredBacklink[] = [];
    for (const row of rows) {
      if (!row.title || !row.url) continue;
      const targetUrl = ensureHttpUrl(row.url);
      if (!targetUrl || !matchesDomain(targetUrl, domain)) continue;
      const wikiSlug = encodeURIComponent(row.title.replace(/ /g, "_"));
      items.push({
        sourceUrl: `https://en.wikipedia.org/wiki/${wikiSlug}`,
        targetUrl,
        sourceDomain: "en.wikipedia.org",
        expectedAnchor: row.title,
        discoverySource: "Wikipedia",
      });
    }
    return { items, ok: true };
  } catch {
    return { items: [], ok: false };
  }
}

async function discoverFromHackerNews(
  domain: string,
  knownPageUrls: string[],
  fetchFn: typeof fetch,
  timeoutMs: number
): Promise<{ items: DiscoveredBacklink[]; ok: boolean }> {
  try {
    const endpoint = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(
      domain
    )}&hitsPerPage=30`;
    const res = await fetchFn(endpoint, {
      headers: { "User-Agent": BOT_UA },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { items: [], ok: false };

    const data = (await res.json()) as {
      hits?: Array<{
        objectID?: string;
        title?: string;
        url?: string;
        story_url?: string;
        story_id?: number;
        comment_text?: string;
      }>;
    };

    const items: DiscoveredBacklink[] = [];
    for (const hit of data.hits ?? []) {
      const candidateUrl = hit.url || hit.story_url;
      const itemId = hit.story_id ? String(hit.story_id) : hit.objectID;
      if (!itemId) continue;

      if (candidateUrl && matchesDomain(candidateUrl, domain)) {
        items.push({
          sourceUrl: `https://news.ycombinator.com/item?id=${itemId}`,
          targetUrl: candidateUrl,
          sourceDomain: "news.ycombinator.com",
          expectedAnchor: hit.title ?? undefined,
          discoverySource: "Hacker News",
        });
      } else if (hit.comment_text && hit.comment_text.toLowerCase().includes(domain)) {
        const matchedTarget = matchBestKnownTarget(
          hit.comment_text,
          domain,
          knownPageUrls
        );
        items.push({
          sourceUrl: `https://news.ycombinator.com/item?id=${hit.objectID ?? itemId}`,
          targetUrl: matchedTarget,
          sourceDomain: "news.ycombinator.com",
          discoverySource: "Hacker News",
        });
      }
    }
    return { items, ok: true };
  } catch {
    return { items: [], ok: false };
  }
}

async function discoverFromStackOverflow(
  domain: string,
  knownPageUrls: string[],
  fetchFn: typeof fetch,
  timeoutMs: number
): Promise<{ items: DiscoveredBacklink[]; ok: boolean }> {
  try {
    const endpoint = `https://api.stackexchange.com/2.3/search/excerpts?order=desc&sort=relevance&q=${encodeURIComponent(
      domain
    )}&site=stackoverflow&pagesize=20`;
    const res = await fetchFn(endpoint, {
      headers: { "User-Agent": BOT_UA },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { items: [], ok: false };

    const data = (await res.json()) as {
      items?: Array<{
        question_id?: number;
        title?: string;
        body?: string;
        excerpt?: string;
      }>;
    };

    const items: DiscoveredBacklink[] = [];
    for (const row of data.items ?? []) {
      if (!row.question_id) continue;
      const text = `${row.body ?? ""} ${row.excerpt ?? ""}`;
      if (!text.toLowerCase().includes(domain)) continue;
      items.push({
        sourceUrl: `https://stackoverflow.com/questions/${row.question_id}`,
        targetUrl: matchBestKnownTarget(text, domain, knownPageUrls),
        sourceDomain: "stackoverflow.com",
        expectedAnchor: row.title ?? undefined,
        discoverySource: "StackOverflow",
      });
    }
    return { items, ok: true };
  } catch {
    return { items: [], ok: false };
  }
}

async function discoverFromReddit(
  domain: string,
  fetchFn: typeof fetch,
  timeoutMs: number
): Promise<{ items: DiscoveredBacklink[]; ok: boolean }> {
  try {
    const endpoint = `https://www.reddit.com/search.json?q=${encodeURIComponent(
      `url:${domain}`
    )}&limit=25`;
    const res = await fetchFn(endpoint, {
      headers: { "User-Agent": BOT_UA },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { items: [], ok: false };

    const data = (await res.json()) as {
      data?: {
        children?: Array<{
          data?: {
            permalink?: string;
            url?: string;
            title?: string;
          };
        }>;
      };
    };

    const items: DiscoveredBacklink[] = [];
    for (const child of data.data?.children ?? []) {
      const post = child.data;
      if (!post?.permalink || !post.url) continue;
      if (!matchesDomain(post.url, domain)) continue;
      items.push({
        sourceUrl: `https://www.reddit.com${post.permalink}`,
        targetUrl: post.url,
        sourceDomain: "reddit.com",
        expectedAnchor: post.title ?? undefined,
        discoverySource: "Reddit",
      });
    }
    return { items, ok: true };
  } catch {
    return { items: [], ok: false };
  }
}

export async function discoverPublicBacklinks(
  domain: string,
  options: DiscoveryOptions = {}
): Promise<DiscoveryReport> {
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8000;
  const knownPageUrls = options.knownPageUrls ?? [];

  const [wiki, hn, so, reddit] = await Promise.all([
    discoverFromWikipedia(domain, fetchFn, timeoutMs),
    discoverFromHackerNews(domain, knownPageUrls, fetchFn, timeoutMs),
    discoverFromStackOverflow(domain, knownPageUrls, fetchFn, timeoutMs),
    discoverFromReddit(domain, fetchFn, timeoutMs),
  ]);

  const dedup = new Map<string, DiscoveredBacklink>();
  for (const item of [...wiki.items, ...hn.items, ...so.items, ...reddit.items]) {
    const key = `${item.sourceUrl}::${item.targetUrl}`;
    if (!dedup.has(key)) {
      dedup.set(key, item);
    }
  }

  return {
    backlinks: Array.from(dedup.values()),
    sourceStats: [
      { source: "Wikipedia", count: wiki.items.length, ok: wiki.ok },
      { source: "Hacker News", count: hn.items.length, ok: hn.ok },
      { source: "StackOverflow", count: so.items.length, ok: so.ok },
      { source: "Reddit", count: reddit.items.length, ok: reddit.ok },
    ],
  };
}

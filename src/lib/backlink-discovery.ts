import { ensureHttpUrl, extractDomain } from "./url-utils";

export interface DiscoveredBacklink {
  sourceUrl: string;
  targetUrl: string;
  sourceDomain: string;
  expectedAnchor?: string;
  domainRating?: number;
  discoverySource: string;
}

export interface DiscoveryCredentials {
  serperApiKey?: string | null;
  dataforseoLogin?: string | null;
  dataforseoPassword?: string | null;
  googleCseApiKey?: string | null;
  googleCseCx?: string | null;
}

export interface DiscoveryOptions {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  knownPageUrls?: string[];
  credentials?: DiscoveryCredentials;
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

async function discoverFromGitHub(
  domain: string,
  knownPageUrls: string[],
  fetchFn: typeof fetch,
  timeoutMs: number
): Promise<{ items: DiscoveredBacklink[]; ok: boolean }> {
  try {
    const endpoint = `https://api.github.com/search/repositories?q=${encodeURIComponent(
      domain
    )}&per_page=15`;
    const res = await fetchFn(endpoint, {
      headers: { "User-Agent": BOT_UA, Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { items: [], ok: false };

    const data = (await res.json()) as {
      items?: Array<{
        html_url?: string;
        full_name?: string;
        homepage?: string;
        description?: string;
      }>;
    };

    const items: DiscoveredBacklink[] = [];
    for (const repo of data.items ?? []) {
      if (!repo.html_url) continue;
      const candidate =
        repo.homepage && matchesDomain(repo.homepage, domain)
          ? repo.homepage
          : matchBestKnownTarget(
              `${repo.description ?? ""} ${repo.homepage ?? ""}`,
              domain,
              knownPageUrls
            );
      items.push({
        sourceUrl: repo.html_url,
        targetUrl: candidate,
        sourceDomain: "github.com",
        expectedAnchor: repo.full_name ?? domain,
        discoverySource: "GitHub",
      });
    }
    return { items, ok: true };
  } catch {
    return { items: [], ok: false };
  }
}

async function discoverFromSerper(
  domain: string,
  knownPageUrls: string[],
  apiKey: string,
  fetchFn: typeof fetch,
  timeoutMs: number
): Promise<{ items: DiscoveredBacklink[]; ok: boolean }> {
  try {
    const brandSlug = domain.split(".")[0]?.toLowerCase() ?? domain.toLowerCase();
    const items: DiscoveredBacklink[] = [];
    let anyOk = false;

    for (const page of [1, 2]) {
      // Serper free tier rejects quotes and -site: operators; use plain domain query
      const res = await fetchFn("https://google.serper.dev/search", {
        method: "POST",
        headers: {
          "X-API-KEY": apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          q: domain,
          page,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) break;
      anyOk = true;

      const data = (await res.json()) as {
        organic?: Array<{
          link?: string;
          title?: string;
          snippet?: string;
        }>;
      };

      const rows = data.organic ?? [];
      for (const row of rows) {
        if (!row.link) continue;
        const sourceUrl = ensureHttpUrl(row.link);
        if (!sourceUrl || matchesDomain(sourceUrl, domain)) continue;
        const sourceDomain = extractDomain(sourceUrl);
        if (sourceDomain.startsWith("google.")) continue;

        const haystack = `${sourceUrl} ${row.title ?? ""} ${row.snippet ?? ""}`.toLowerCase();
        if (!haystack.includes(domain.toLowerCase()) && !haystack.includes(brandSlug)) {
          continue;
        }

        items.push({
          sourceUrl,
          targetUrl: matchBestKnownTarget(
            `${row.snippet ?? ""} ${row.title ?? ""}`,
            domain,
            knownPageUrls
          ),
          sourceDomain,
          expectedAnchor: row.title ?? undefined,
          discoverySource: "Google Search (Serper)",
        });
      }

      if (rows.length < 10) break;
    }

    return { items, ok: anyOk };
  } catch {
    return { items: [], ok: false };
  }
}

async function discoverFromDataForSeo(
  domain: string,
  login: string,
  password: string,
  fetchFn: typeof fetch,
  timeoutMs: number
): Promise<{ items: DiscoveredBacklink[]; ok: boolean }> {
  try {
    const auth = Buffer.from(`${login}:${password}`).toString("base64");
    const res = await fetchFn(
      "https://api.dataforseo.com/v3/backlinks/backlinks/live",
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${auth}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify([
          {
            target: domain,
            limit: 50,
            mode: "as_is",
            order_by: ["rank,desc"],
          },
        ]),
        signal: AbortSignal.timeout(timeoutMs),
      }
    );
    if (!res.ok) return { items: [], ok: false };

    const data = (await res.json()) as {
      tasks?: Array<{
        result?: Array<{
          items?: Array<{
            url_from?: string;
            url_to?: string;
            anchor?: string;
            domain_from_rank?: number;
          }>;
        }>;
      }>;
    };

    const rows = data.tasks?.[0]?.result?.[0]?.items ?? [];
    const items: DiscoveredBacklink[] = [];
    for (const row of rows) {
      const sourceUrl = row.url_from ? ensureHttpUrl(row.url_from) : null;
      const targetUrl = row.url_to ? ensureHttpUrl(row.url_to) : null;
      if (!sourceUrl || !targetUrl) continue;
      items.push({
        sourceUrl,
        targetUrl,
        sourceDomain: extractDomain(sourceUrl),
        expectedAnchor: row.anchor || undefined,
        domainRating:
          typeof row.domain_from_rank === "number"
            ? Math.min(100, Math.max(0, Math.round(row.domain_from_rank / 10)))
            : undefined,
        discoverySource: "DataForSEO",
      });
    }
    return { items, ok: true };
  } catch {
    return { items: [], ok: false };
  }
}

async function discoverFromGoogleCse(
  domain: string,
  knownPageUrls: string[],
  apiKey: string,
  cx: string,
  fetchFn: typeof fetch,
  timeoutMs: number
): Promise<{ items: DiscoveredBacklink[]; ok: boolean }> {
  try {
    const items: DiscoveredBacklink[] = [];
    let anyOk = false;

    for (const start of [1, 11]) {
      const endpoint = `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(
        apiKey
      )}&cx=${encodeURIComponent(cx)}&q=${encodeURIComponent(
        `"${domain}" -site:${domain}`
      )}&num=10&start=${start}`;

      const res = await fetchFn(endpoint, {
        headers: { "User-Agent": BOT_UA },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) break;
      anyOk = true;

      const data = (await res.json()) as {
        items?: Array<{
          link?: string;
          title?: string;
          snippet?: string;
        }>;
      };

      const rows = data.items ?? [];
      for (const row of rows) {
        if (!row.link) continue;
        const sourceUrl = ensureHttpUrl(row.link);
        if (!sourceUrl || matchesDomain(sourceUrl, domain)) continue;
        items.push({
          sourceUrl,
          targetUrl: matchBestKnownTarget(
            `${row.snippet ?? ""} ${row.title ?? ""}`,
            domain,
            knownPageUrls
          ),
          sourceDomain: extractDomain(sourceUrl),
          expectedAnchor: row.title ?? undefined,
          discoverySource: "Google Custom Search",
        });
      }

      if (rows.length < 10) break;
    }

    return { items, ok: anyOk };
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
  const serperKey =
    options.credentials?.serperApiKey?.trim() || process.env.SERPER_API_KEY?.trim();
  const dfsLogin =
    options.credentials?.dataforseoLogin?.trim() ||
    process.env.DATAFORSEO_LOGIN?.trim();
  const dfsPassword =
    options.credentials?.dataforseoPassword?.trim() ||
    process.env.DATAFORSEO_PASSWORD?.trim();
  const googleCseKey =
    options.credentials?.googleCseApiKey?.trim() ||
    process.env.GOOGLE_CSE_API_KEY?.trim();
  const googleCseCx =
    options.credentials?.googleCseCx?.trim() || process.env.GOOGLE_CSE_CX?.trim();

  const tasks: Array<
    Promise<{ name: string; result: { items: DiscoveredBacklink[]; ok: boolean } }>
  > = [
    discoverFromWikipedia(domain, fetchFn, timeoutMs).then((result) => ({
      name: "Wikipedia",
      result,
    })),
    discoverFromHackerNews(domain, knownPageUrls, fetchFn, timeoutMs).then(
      (result) => ({ name: "Hacker News", result })
    ),
    discoverFromStackOverflow(domain, knownPageUrls, fetchFn, timeoutMs).then(
      (result) => ({ name: "StackOverflow", result })
    ),
    discoverFromReddit(domain, fetchFn, timeoutMs).then((result) => ({
      name: "Reddit",
      result,
    })),
    discoverFromGitHub(domain, knownPageUrls, fetchFn, timeoutMs).then((result) => ({
      name: "GitHub",
      result,
    })),
  ];

  if (serperKey) {
    tasks.push(
      discoverFromSerper(domain, knownPageUrls, serperKey, fetchFn, timeoutMs).then(
        (result) => ({ name: "Serper (Google)", result })
      )
    );
  }

  if (dfsLogin && dfsPassword) {
    tasks.push(
      discoverFromDataForSeo(
        domain,
        dfsLogin,
        dfsPassword,
        fetchFn,
        timeoutMs
      ).then((result) => ({ name: "DataForSEO", result }))
    );
  }

  if (googleCseKey && googleCseCx) {
    tasks.push(
      discoverFromGoogleCse(
        domain,
        knownPageUrls,
        googleCseKey,
        googleCseCx,
        fetchFn,
        timeoutMs
      ).then((result) => ({ name: "Google Custom Search", result }))
    );
  }

  const settled = await Promise.all(tasks);

  const dedup = new Map<string, DiscoveredBacklink>();
  const sourceStats: Array<{ source: string; count: number; ok: boolean }> = [];

  for (const { name, result } of settled) {
    sourceStats.push({ source: name, count: result.items.length, ok: result.ok });
    for (const item of result.items) {
      const key = `${item.sourceUrl}::${item.targetUrl}`;
      if (!dedup.has(key)) {
        dedup.set(key, item);
      }
    }
  }

  return {
    backlinks: Array.from(dedup.values()),
    sourceStats,
  };
}

const PRIVATE_IPV4_PATTERNS = [
  /^127\./,
  /^10\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
];

export function normalizeDomain(input: string): string {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return "";
  try {
    const withProto = trimmed.includes("://") ? trimmed : `https://${trimmed}`;
    const url = new URL(withProto);
    return url.hostname.replace(/^www\./, "");
  } catch {
    return trimmed.replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0] ?? "";
  }
}

export function extractDomain(urlStr: string): string {
  try {
    return new URL(urlStr).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return normalizeDomain(urlStr);
  }
}

export function ensureHttpUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function isBlockedLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "::1" ||
    host === "[::1]" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  return PRIVATE_IPV4_PATTERNS.some((pattern) => pattern.test(host));
}

export function isSafePublicUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    return !isBlockedLocalHost(parsed.hostname);
  } catch {
    return false;
  }
}

export function normalizeComparableUrl(urlStr: string): string {
  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    const search = parsed.search;
    return `${parsed.protocol}//${host}${pathname}${search}`;
  } catch {
    return urlStr.trim().toLowerCase().replace(/\/+$/, "");
  }
}

export function suggestParentUrl(targetUrl: string, projectDomain: string): string {
  try {
    const parsed = new URL(targetUrl);
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (segments.length > 1) {
      segments.pop();
      return `${parsed.protocol}//${parsed.hostname}/${segments.join("/")}/`;
    }
    return `${parsed.protocol}//${parsed.hostname}/`;
  } catch {
    return `https://${projectDomain}/`;
  }
}

const IGNORED_SEARCH_HOSTS = [
  "google.com",
  "google.co.in",
  "google.co.uk",
  "google.ca",
  "accounts.google.com",
  "support.google.com",
  "policies.google.com",
  "maps.google.com",
  "translate.google.com",
  "webcache.googleusercontent.com",
  "gstatic.com",
  "googleapis.com",
  "googletagmanager.com",
  "w3.org",
  "schema.org",
];

export function extractExternalUrlsFromText(
  rawText: string,
  projectDomain: string
): string[] {
  const root = normalizeDomain(projectDomain);
  const matches = rawText.match(/https?:\/\/[^\s"'<>()[\]]+/gi) ?? [];
  const seen = new Set<string>();

  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;:!?)]+$/, "");
    try {
      const parsed = new URL(cleaned);
      const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
      if (!host || !host.includes(".")) continue;
      if (host === root || host.endsWith(`.${root}`)) continue;
      if (
        IGNORED_SEARCH_HOSTS.some(
          (ignored) => host === ignored || host.endsWith(`.${ignored}`)
        )
      ) {
        continue;
      }
      seen.add(parsed.toString());
    } catch {
      // skip invalid URLs
    }
  }

  return Array.from(seen);
}

import Papa from "papaparse";
import {
  ensureHttpUrl,
  extractDomain,
  extractExternalUrlsFromText,
} from "./url-utils";

export interface ParsedBacklinkInput {
  sourceUrl: string;
  targetUrl: string;
  sourceDomain: string;
  expectedAnchor?: string;
  domainRating?: number;
  notes?: string;
}

const SOURCE_KEYS = [
  "referring page url",
  "source url",
  "source_url",
  "source",
  "referring url",
  "url from",
  "page url",
  "linking page",
  "from",
];

const TARGET_KEYS = [
  "target url",
  "target_url",
  "target",
  "url to",
  "destination",
  "to",
  "linked page",
];

const ANCHOR_KEYS = ["anchor", "anchor text", "expected anchor", "anchor_text"];
const DR_KEYS = ["domain rating", "dr", "da", "domain authority", "authority score", "domain_rating"];

function pickColumn(row: Record<string, string>, candidates: string[]): string | undefined {
  const entries = Object.entries(row);
  for (const candidate of candidates) {
    const match = entries.find(([key]) => key.trim().toLowerCase() === candidate);
    if (match && match[1]?.trim()) {
      return match[1].trim();
    }
  }
  return undefined;
}

export function parseBacklinksInput(
  rawText: string,
  projectDomain: string
): { items: ParsedBacklinkInput[]; skipped: number } {
  const trimmed = rawText.trim();
  if (!trimmed) return { items: [], skipped: 0 };

  const defaultTarget = `https://${projectDomain}/`;
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  // Detect if input is a plain URL list (no commas/tabs, or single-line URLs)
  const firstLine = lines[0] ?? "";
  const looksLikeHeaderCsv =
    (firstLine.includes(",") || firstLine.includes("\t")) &&
    !/^https?:\/\//i.test(firstLine.split(/[,\t]/)[0]?.trim() ?? "");

  const items: ParsedBacklinkInput[] = [];
  let skipped = 0;

  if (looksLikeHeaderCsv) {
    const parsed = Papa.parse<Record<string, string>>(trimmed, {
      header: true,
      skipEmptyLines: true,
    });

    for (const row of parsed.data) {
      const rawSource = pickColumn(row, SOURCE_KEYS);
      const rawTarget = pickColumn(row, TARGET_KEYS) ?? defaultTarget;
      const sourceUrl = rawSource ? ensureHttpUrl(rawSource) : null;
      const targetUrl = ensureHttpUrl(rawTarget);

      if (!sourceUrl || !targetUrl) {
        skipped++;
        continue;
      }

      const drRaw = pickColumn(row, DR_KEYS);
      const drParsed = drRaw ? Number.parseInt(drRaw, 10) : NaN;

      items.push({
        sourceUrl,
        targetUrl,
        sourceDomain: extractDomain(sourceUrl),
        expectedAnchor: pickColumn(row, ANCHOR_KEYS),
        domainRating: Number.isFinite(drParsed) ? Math.min(100, Math.max(0, drParsed)) : undefined,
      });
    }
    return { items, skipped };
  }

  // Otherwise parse line-by-line: `sourceUrl` or `sourceUrl, targetUrl, anchor, dr`
  for (const line of lines) {
    const parts = line.split(/[,\t]/).map((p) => p.trim());
    const sourceUrl = ensureHttpUrl(parts[0] ?? "");
    const targetUrl = ensureHttpUrl(parts[1] || defaultTarget);
    if (!sourceUrl || !targetUrl) {
      skipped++;
      continue;
    }
    const drParsed = parts[3] ? Number.parseInt(parts[3], 10) : NaN;
    items.push({
      sourceUrl,
      targetUrl,
      sourceDomain: extractDomain(sourceUrl),
      expectedAnchor: parts[2] || undefined,
      domainRating: Number.isFinite(drParsed) ? Math.min(100, Math.max(0, drParsed)) : undefined,
    });
  }

  // Fallback for copied web tables or mixed text from free backlink checkers
  if (items.length === 0) {
    const extracted = extractExternalUrlsFromText(trimmed, projectDomain);
    for (const url of extracted) {
      items.push({
        sourceUrl: url,
        targetUrl: defaultTarget,
        sourceDomain: extractDomain(url),
      });
    }
    if (extracted.length > 0) {
      return { items, skipped: 0 };
    }
  }

  return { items, skipped };
}

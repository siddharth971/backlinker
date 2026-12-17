"use client";

import { useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Compass,
  ExternalLink,
  FileText,
  Link2,
  Sparkles,
} from "lucide-react";
import type { BacklinkItem, SitePageItem } from "./types";

interface SitePagesViewProps {
  pages: SitePageItem[];
  backlinks: BacklinkItem[];
  sitemapUrl: string | null;
  lastDiscoveredAt: string | null;
  discovering: boolean;
  onRunDiscover: () => void;
  onFilterBacklinksForUrl: (pageUrl: string) => void;
  onImproveUrl: (pageUrl: string) => void;
}

function safeParseArray(json: string | null): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function SitePagesView({
  pages,
  backlinks,
  sitemapUrl,
  lastDiscoveredAt,
  discovering,
  onRunDiscover,
  onFilterBacklinksForUrl,
  onImproveUrl,
}: SitePagesViewProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  if (pages.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center space-y-4">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
          <Compass className="h-6 w-6" />
        </div>
        <div className="space-y-1.5 max-w-md mx-auto">
          <h3 className="text-base font-semibold text-slate-900">
            Explore Sitemap & Generate Page Content Details
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed">
            Click Auto-Discover to locate this site&apos;s XML sitemap (or crawl
            homepage links), retrieve every page&apos;s title, headings, word count,
            keywords, and content summary, and then collect public backlinks.
          </p>
        </div>
        <button
          onClick={onRunDiscover}
          disabled={discovering}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          <Compass className={`h-4 w-4 ${discovering ? "animate-spin" : ""}`} />
          {discovering ? "Exploring Sitemap & Discovering..." : "Auto-Discover Sitemap & Backlinks"}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-slate-900">
              {pages.length} Site Pages Explored
            </span>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] text-slate-600 font-mono">
              {sitemapUrl ?? "Homepage internal crawl"}
            </span>
          </div>
          {lastDiscoveredAt && (
            <p className="text-slate-500">
              Last crawled: {new Date(lastDiscoveredAt).toLocaleString()}
            </p>
          )}
        </div>

        <button
          onClick={onRunDiscover}
          disabled={discovering}
          className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
        >
          <Compass className={`h-3.5 w-3.5 ${discovering ? "animate-spin" : ""}`} />
          {discovering ? "Re-exploring..." : "Refresh Sitemap & Backlinks"}
        </button>
      </div>

      <div className="space-y-3">
        {pages.map((page) => {
          const headings = safeParseArray(page.headingsJson);
          const keywords = safeParseArray(page.keywordsJson);
          const isExpanded = expandedId === page.id;

          let pagePath = page.url;
          try {
            pagePath = new URL(page.url).pathname || "/";
          } catch {
            pagePath = page.url;
          }

          const matchingBacklinksCount = backlinks.filter((b) => {
            try {
              const targetPath = new URL(b.targetUrl).pathname || "/";
              return b.targetUrl === page.url || targetPath === pagePath;
            } catch {
              return b.targetUrl === page.url;
            }
          }).length;

          return (
            <div
              key={page.id}
              className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-2xs"
            >
              <div
                onClick={() => setExpandedId(isExpanded ? null : page.id)}
                className="p-4 sm:p-5 cursor-pointer hover:bg-slate-50/70 transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                        page.httpStatus && page.httpStatus >= 200 && page.httpStatus < 300
                          ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                          : "bg-rose-50 text-rose-700 border border-rose-200"
                      }`}
                    >
                      HTTP {page.httpStatus ?? "ERR"}
                    </span>
                    <h3 className="text-sm font-semibold text-slate-900 truncate">
                      {page.title || page.h1 || pagePath}
                    </h3>
                  </div>

                  <div className="flex items-center gap-1.5 text-xs font-mono text-indigo-600 truncate">
                    <span className="truncate">{page.url}</span>
                    <a
                      href={page.url}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="text-slate-400 hover:text-indigo-600 shrink-0"
                    >
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>

                  {page.contentSummary && (
                    <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                      {page.contentSummary}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 shrink-0 text-xs">
                  <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-1.5 text-center">
                    <span className="block text-[10px] text-slate-400 uppercase">Words</span>
                    <span className="font-semibold text-slate-800">
                      {page.wordCount ?? 0}
                    </span>
                  </div>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-1.5 text-center">
                    <span className="block text-[10px] text-slate-400 uppercase">Int / Ext</span>
                    <span className="font-semibold text-slate-800">
                      {page.internalLinksCount ?? 0} / {page.externalLinksCount ?? 0}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onImproveUrl(page.url);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-700"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Improve Link
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onFilterBacklinksForUrl(pagePath === "/" ? page.url : pagePath);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    {matchingBacklinksCount} Backlinks
                  </button>
                  <div className="text-slate-400">
                    {isExpanded ? (
                      <ChevronUp className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                  </div>
                </div>
              </div>

              {isExpanded && (
                <div className="border-t border-slate-100 bg-slate-50/60 p-5 space-y-4 text-xs">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <span className="font-semibold uppercase tracking-wide text-[11px] text-slate-500">
                        H1 & Meta Description
                      </span>
                      <p className="font-medium text-slate-900">
                        H1: {page.h1 ?? "—"}
                      </p>
                      <p className="text-slate-600 leading-relaxed">
                        {page.metaDescription ?? "No meta description detected."}
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <span className="font-semibold uppercase tracking-wide text-[11px] text-slate-500 flex items-center gap-1">
                        <Sparkles className="h-3 w-3 text-amber-500" />
                        Backlink & Linkability Insight
                      </span>
                      <p className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-slate-800 leading-relaxed">
                        {page.linkableAngle ?? "—"}
                      </p>
                    </div>
                  </div>

                  {keywords.length > 0 && (
                    <div className="space-y-1.5">
                      <span className="font-semibold uppercase tracking-wide text-[11px] text-slate-500">
                        Extracted Topic Keywords
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {keywords.map((kw) => (
                          <span
                            key={kw}
                            className="rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-[11px] text-slate-700"
                          >
                            {kw}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {headings.length > 0 && (
                    <div className="space-y-1.5">
                      <span className="font-semibold uppercase tracking-wide text-[11px] text-slate-500 flex items-center gap-1">
                        <FileText className="h-3 w-3 text-slate-400" />
                        Page Outline (H2 / H3)
                      </span>
                      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-slate-700">
                        {headings.map((h, i) => (
                          <li
                            key={`${h}-${i}`}
                            className="rounded-lg bg-white border border-slate-200 px-2.5 py-1.5 truncate"
                          >
                            {h}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

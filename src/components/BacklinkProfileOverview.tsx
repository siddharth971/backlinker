"use client";

import { Globe, Link2, ShieldCheck } from "lucide-react";
import type { BacklinkItem } from "./types";

interface BacklinkProfileOverviewProps {
  domain: string;
  backlinks: BacklinkItem[];
  avgHealthScore: number | null;
}

export function BacklinkProfileOverview({
  domain,
  backlinks,
  avgHealthScore,
}: BacklinkProfileOverviewProps) {
  if (backlinks.length === 0) return null;

  const uniqueDomains = new Set(backlinks.map((b) => b.sourceDomain)).size;

  const auditedWithRel = backlinks.filter((b) => Boolean(b.relType));
  const followCount = auditedWithRel.filter((b) => b.relType === "dofollow").length;
  const nofollowCount = auditedWithRel.length - followCount;

  const followPct =
    auditedWithRel.length > 0
      ? Math.round((followCount / auditedWithRel.length) * 100)
      : 0;
  const nofollowPct =
    auditedWithRel.length > 0 ? 100 - followPct : 0;

  const drItems = backlinks.filter((b) => typeof b.domainRating === "number");
  const avgDr =
    drItems.length > 0
      ? Math.round(
          drItems.reduce((sum, b) => sum + (b.domainRating ?? 0), 0) /
            drItems.length
        )
      : null;

  const liveCount = backlinks.filter((b) => b.status === "LIVE").length;
  const livePct = Math.round((liveCount / backlinks.length) * 100);

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Globe className="h-4 w-4 text-indigo-600" />
          <h2 className="text-sm font-semibold text-slate-900">
            Backlink Profile Overview — {domain}
          </h2>
        </div>
        <span className="text-[11px] text-slate-500">
          Computed locally from {backlinks.length} tracked backlinks (no external API)
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
        {/* Follow vs Nofollow Breakdown */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
          <span className="block text-xs font-semibold text-slate-700">
            Follow vs. Nofollow Links
          </span>
          {auditedWithRel.length === 0 ? (
            <p className="text-xs text-slate-500">
              Audit links to measure dofollow vs. nofollow ratio.
            </p>
          ) : (
            <>
              <div className="h-3 w-full rounded-full bg-slate-200 overflow-hidden flex">
                <div
                  className="bg-indigo-600 h-full transition-all"
                  style={{ width: `${followPct}%` }}
                  title={`Follow: ${followPct}%`}
                />
                <div
                  className="bg-sky-300 h-full transition-all"
                  style={{ width: `${nofollowPct}%` }}
                  title={`Nofollow: ${nofollowPct}%`}
                />
              </div>
              <div className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-indigo-600" />
                  <span className="text-slate-700">
                    Follow <strong>{followPct}%</strong> ({followCount})
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-sky-300" />
                  <span className="text-slate-700">
                    Nofollow <strong>{nofollowPct}%</strong> ({nofollowCount})
                  </span>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Total Backlinks & Referring Domains */}
        <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-xl border border-slate-200 p-4 space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Tracked Backlinks</span>
              <Link2 className="h-3.5 w-3.5 text-indigo-500" />
            </div>
            <div className="text-2xl font-bold text-slate-900">
              {backlinks.length.toLocaleString()}
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full bg-indigo-600 rounded-full"
                style={{ width: `${Math.max(8, livePct)}%` }}
              />
            </div>
            <span className="block text-[11px] text-slate-500">
              {livePct}% verified live (200 OK)
            </span>
          </div>

          <div className="rounded-xl border border-slate-200 p-4 space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Referring Domains</span>
              <Globe className="h-3.5 w-3.5 text-sky-500" />
            </div>
            <div className="text-2xl font-bold text-slate-900">
              {uniqueDomains.toLocaleString()}
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full bg-sky-500 rounded-full"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round((uniqueDomains / backlinks.length) * 100)
                  )}%`,
                }}
              />
            </div>
            <span className="block text-[11px] text-slate-500">
              Unique hostnames linking in
            </span>
          </div>

          <div className="rounded-xl border border-slate-200 p-4 space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>{avgDr !== null ? "Avg Domain Rating" : "Link Health"}</span>
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
            </div>
            <div className="text-2xl font-bold text-slate-900">
              {avgDr !== null ? avgDr : avgHealthScore ?? "—"}
              <span className="text-xs font-normal text-slate-400"> / 100</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full bg-emerald-500 rounded-full"
                style={{ width: `${avgDr ?? avgHealthScore ?? 0}%` }}
              />
            </div>
            <span className="block text-[11px] text-slate-500">
              {avgDr !== null
                ? `From ${drItems.length} DR-tagged links`
                : "Average audit health score"}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

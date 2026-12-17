"use client";

import { useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  Mail,
  RefreshCw,
  Search,
  Sparkles,
  Wrench,
} from "lucide-react";
import type {
  BrokenOutboundLink,
  InternalBooster,
  LinkIssue,
  LinkOptimizationItem,
  LinkProspect,
  OutreachPitch,
} from "./types";

interface LinkImproverViewProps {
  projectId: string;
  projectDomain: string;
  optimizations: LinkOptimizationItem[];
  sitePageUrls: string[];
  initialUrl?: string;
  onAnalyzed: (item: LinkOptimizationItem) => void;
}

function parseJson<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function LinkImproverView({
  projectId,
  projectDomain,
  optimizations,
  sitePageUrls,
  initialUrl,
  onAnalyzed,
}: LinkImproverViewProps) {
  const [targetUrl, setTargetUrl] = useState(
    initialUrl || optimizations[0]?.targetUrl || `https://${projectDomain}/`
  );
  const [selectedId, setSelectedId] = useState<string | null>(
    optimizations[0]?.id ?? null
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const activeOpt =
    optimizations.find((o) => o.id === selectedId) ?? optimizations[0] ?? null;

  function copyText(key: string, text: string) {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  }

  async function handleAnalyze(urlToAnalyze: string) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/improve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetUrl: urlToAnalyze }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to analyze URL.");
        return;
      }
      setSelectedId(data.optimization.id);
      onAnalyzed(data.optimization);
    } catch {
      setError("Network error while analyzing URL.");
    } finally {
      setLoading(false);
    }
  }

  const issues = parseJson<LinkIssue[]>(activeOpt?.issuesJson, []);
  const internalBoosters = parseJson<InternalBooster[]>(
    activeOpt?.internalBoostersJson,
    []
  );
  const brokenOutbound = parseJson<BrokenOutboundLink[]>(
    activeOpt?.brokenOutboundJson,
    []
  );
  const outreachPitches = parseJson<OutreachPitch[]>(
    activeOpt?.outreachPitchesJson,
    []
  );
  const prospects = parseJson<LinkProspect[]>(activeOpt?.prospectsJson, []);
  const prospectQueries = parseJson<Array<{ label: string; query: string }>>(
    activeOpt?.prospectQueriesJson,
    []
  );

  return (
    <div className="space-y-6">
      {/* URL Input Bar */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Give Any Target Link to Improve Its Backlink Performance
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Paste a page URL—Backlinker audits its linkability, finds internal pages
            on your site that should link to it, checks broken outbound links, and
            surfaces live link prospects + outreach emails.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleAnalyze(targetUrl);
          }}
          className="flex flex-col sm:flex-row gap-2.5"
        >
          <input
            type="text"
            required
            value={targetUrl}
            onChange={(e) => setTargetUrl(e.target.value)}
            placeholder={`https://${projectDomain}/your-page`}
            className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50 shrink-0"
          >
            {loading ? (
              <RefreshCw className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            {loading ? "Analyzing Link..." : "Improve This Link"}
          </button>
        </form>

        {sitePageUrls.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-slate-400">Quick pick from sitemap:</span>
            {sitePageUrls.slice(0, 5).map((u) => {
              let label = u;
              try {
                label = new URL(u).pathname || "/";
              } catch {
                label = u;
              }
              return (
                <button
                  key={u}
                  type="button"
                  onClick={() => {
                    setTargetUrl(u);
                    handleAnalyze(u);
                  }}
                  className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-mono text-slate-600 hover:bg-indigo-50 hover:text-indigo-700 hover:border-indigo-200"
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}

        {error && (
          <div className="rounded-lg bg-rose-50 border border-rose-200 px-3.5 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}
      </section>

      {/* Previous Analyses Selector */}
      {optimizations.length > 1 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {optimizations.map((opt) => (
            <button
              key={opt.id}
              onClick={() => {
                setSelectedId(opt.id);
                setTargetUrl(opt.targetUrl);
              }}
              className={`rounded-xl border px-3 py-1.5 text-xs font-mono whitespace-nowrap transition-colors ${
                activeOpt?.id === opt.id
                  ? "border-indigo-600 bg-indigo-50 text-indigo-700 font-semibold"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              {opt.targetUrl} ({opt.linkabilityScore}/100)
            </button>
          ))}
        </div>
      )}

      {activeOpt && (
        <div className="space-y-6">
          {/* Score & Technical Snapshot */}
          <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Linkability Score</span>
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-700">
                  HTTP {activeOpt.httpStatus ?? "ERR"}
                </span>
              </div>
              <div className="flex items-baseline gap-2">
                <span
                  className={`text-4xl font-bold ${
                    activeOpt.linkabilityScore >= 80
                      ? "text-emerald-600"
                      : activeOpt.linkabilityScore >= 55
                      ? "text-amber-600"
                      : "text-rose-600"
                  }`}
                >
                  {activeOpt.linkabilityScore}
                </span>
                <span className="text-xs text-slate-400">/ 100</span>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                <div className="rounded-lg bg-slate-50 p-2 border border-slate-100">
                  <span className="block text-[10px] text-slate-400 uppercase">Words</span>
                  <span className="font-semibold text-slate-800">
                    {activeOpt.wordCount}
                  </span>
                </div>
                <div className="rounded-lg bg-slate-50 p-2 border border-slate-100">
                  <span className="block text-[10px] text-slate-400 uppercase">Schema</span>
                  <span className="font-semibold text-slate-800">
                    {activeOpt.hasSchemaOrg ? "JSON-LD Found" : "Missing"}
                  </span>
                </div>
              </div>
            </div>

            <div className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <Wrench className="h-3.5 w-3.5 text-indigo-600" />
                On-Page Improvements to Earn More Backlinks ({issues.length})
              </div>
              {issues.length === 0 ? (
                <div className="flex items-center gap-2 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl p-3.5">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>
                    Page is technically healthy, indexed, canonicalized, and deep
                    enough to attract editorial backlinks.
                  </span>
                </div>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {issues.map((issue, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs space-y-1"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                            issue.severity === "high"
                              ? "bg-rose-100 text-rose-700"
                              : issue.severity === "medium"
                              ? "bg-amber-100 text-amber-700"
                              : "bg-slate-200 text-slate-700"
                          }`}
                        >
                          {issue.severity}
                        </span>
                        <span className="font-semibold text-slate-900">
                          {issue.title}
                        </span>
                      </div>
                      <p className="text-slate-600 leading-relaxed">{issue.fix}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Internal Link Boosters */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <Link2 className="h-4 w-4 text-indigo-600" />
                  Internal Link Boosters (Instant Equity from Your Own Site)
                </h3>
                <p className="text-xs text-slate-500">
                  Related pages on {projectDomain} checked live to see if they pass
                  internal link equity to this URL.
                </p>
              </div>
            </div>

            {internalBoosters.length === 0 ? (
              <p className="text-xs text-slate-500">
                Run Autopilot on {projectDomain} first so Backlinker can scan sibling
                site pages for internal linking opportunities.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden text-xs">
                {internalBoosters.map((b) => (
                  <div
                    key={b.sourceUrl}
                    className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        {b.alreadyLinks ? (
                          <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                            Already Links
                          </span>
                        ) : (
                          <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                            Add Internal Link
                          </span>
                        )}
                        <span className="font-semibold text-slate-900 truncate">
                          {b.title}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 truncate">
                        {b.sourceUrl}
                      </div>
                    </div>

                    {!b.alreadyLinks && (
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1 text-[11px] text-slate-700">
                          Anchor: <strong>{b.suggestedAnchor}</strong>
                        </span>
                        <button
                          onClick={() =>
                            copyText(
                              `anchor-${b.sourceUrl}`,
                              `<a href="${activeOpt.targetUrl}">${b.suggestedAnchor}</a>`
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-100"
                        >
                          {copiedKey === `anchor-${b.sourceUrl}` ? (
                            <Check className="h-3 w-3" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          Copy HTML
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Broken Outbound Links on Target Page */}
          {brokenOutbound.length > 0 && (
            <section className="rounded-2xl border border-rose-200 bg-rose-50/40 p-5 space-y-3">
              <h3 className="text-sm font-semibold text-rose-900 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-rose-600" />
                Broken Outbound Links Found on This Page ({brokenOutbound.length})
              </h3>
              <div className="space-y-2 text-xs">
                {brokenOutbound.map((item) => (
                  <div
                    key={item.url}
                    className="rounded-xl border border-rose-200 bg-white p-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">
                        Anchor: {item.anchor}
                      </div>
                      <div className="font-mono text-[11px] text-rose-700 truncate">
                        {item.url}
                      </div>
                    </div>
                    <span className="rounded-md bg-rose-100 px-2 py-0.5 font-semibold text-rose-700 shrink-0">
                      HTTP {item.status ?? "ERR"}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Link-Building Prospects */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <Search className="h-4 w-4 text-indigo-600" />
                  Where to Get New Backlinks (Link Prospects)
                </h3>
                <p className="text-xs text-slate-500">
                  Target sites and resource pages in your exact topic to pitch{" "}
                  <span className="font-mono">{activeOpt.targetUrl}</span>.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {prospectQueries.map((q) => (
                  <a
                    key={q.query}
                    href={`https://www.google.com/search?q=${encodeURIComponent(q.query)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-100"
                  >
                    <ArrowUpRight className="h-3 w-3" />
                    {q.label}
                  </a>
                ))}
              </div>
            </div>

            {prospects.length === 0 ? (
              <p className="text-xs text-slate-500">
                Click any Google prospect button above to find resource pages &
                roundups in your Chrome browser, or re-run analysis with your Serper
                key active.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {prospects.map((p) => (
                  <div
                    key={p.url}
                    className="rounded-xl border border-slate-200 p-3.5 space-y-1.5 hover:border-indigo-200"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                        {p.sourceDomain}
                      </span>
                      <a
                        href={p.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-indigo-600 hover:underline font-medium"
                      >
                        Visit
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                    <div className="font-semibold text-slate-900 line-clamp-1">
                      {p.title}
                    </div>
                    {p.snippet && (
                      <p className="text-slate-600 line-clamp-2 leading-relaxed">
                        {p.snippet}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Outreach Pitches */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Mail className="h-4 w-4 text-indigo-600" />
              Ready-to-Send Backlink Outreach Pitches
            </h3>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
              {outreachPitches.map((pitch, idx) => (
                <div
                  key={pitch.angle}
                  className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2">
                    <span className="inline-block rounded-md bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                      {pitch.angle}
                    </span>
                    <div className="font-semibold text-slate-900">
                      Subject: {pitch.subject}
                    </div>
                    <pre className="whitespace-pre-wrap font-sans text-slate-600 leading-relaxed">
                      {pitch.body}
                    </pre>
                  </div>

                  <div className="flex items-center gap-2 pt-2 border-t border-slate-200">
                    <button
                      onClick={() =>
                        copyText(
                          `pitch-${idx}`,
                          `Subject: ${pitch.subject}\n\n${pitch.body}`
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                    >
                      {copiedKey === `pitch-${idx}` ? (
                        <Check className="h-3 w-3 text-emerald-600" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      {copiedKey === `pitch-${idx}` ? "Copied!" : "Copy Pitch"}
                    </button>
                    <a
                      href={`mailto:?subject=${encodeURIComponent(
                        pitch.subject
                      )}&body=${encodeURIComponent(pitch.body)}`}
                      className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 font-medium text-white hover:bg-indigo-700"
                    >
                      <Mail className="h-3 w-3" />
                      Email
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

"use client";

import { useMemo, useState } from "react";
import { Check, Copy, ExternalLink, Search, Sparkles, X } from "lucide-react";
import { extractExternalUrlsFromText } from "@/lib/url-utils";

interface GoogleBrowserModalProps {
  open: boolean;
  projectId: string;
  projectName: string;
  projectDomain: string;
  onClose: () => void;
  onImported: (count: number) => void;
}

export function GoogleBrowserModal({
  open,
  projectId,
  projectName,
  projectDomain,
  onClose,
  onImported,
}: GoogleBrowserModalProps) {
  const [rawText, setRawText] = useState("");
  const [importing, setImporting] = useState(false);
  const [copiedBookmarklet, setCopiedBookmarklet] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const detectedUrls = useMemo(
    () => extractExternalUrlsFromText(rawText, projectDomain),
    [rawText, projectDomain]
  );

  if (!open) return null;

  const queries = [
    {
      label: "Exact Domain Backlinks & Mentions",
      query: `"${projectDomain}" -site:${projectDomain}`,
    },
    {
      label: "WWW & Subdomain Mentions",
      query: `("www.${projectDomain}" OR "${projectDomain}") -site:${projectDomain}`,
    },
    ...(projectName.toLowerCase() !== projectDomain.toLowerCase()
      ? [
          {
            label: `Brand Mentions ("${projectName}")`,
            query: `"${projectName}" -site:${projectDomain}`,
          },
        ]
      : []),
  ];

  const bookmarkletCode = `javascript:(()=>{const u=[...new Set([...document.querySelectorAll('#search a[href]')].map(a=>a.href).filter(h=>/^https?:/.test(h)&&!h.includes('google.')&&!h.includes('${projectDomain}')))];navigator.clipboard.writeText(u.join('\\n')).then(()=>alert('Copied '+u.length+' referring URLs! Paste them into Backlinker.'));})();`;

  function copyBookmarklet() {
    navigator.clipboard.writeText(bookmarkletCode);
    setCopiedBookmarklet(true);
    setTimeout(() => setCopiedBookmarklet(false), 2000);
  }

  async function handleImport(e: React.FormEvent) {
    e.preventDefault();
    if (detectedUrls.length === 0) {
      setError("No external URLs detected yet. Paste URLs or Google search text above.");
      return;
    }
    setImporting(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawText,
          runAudit: true,
          extractMixedUrls: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Import failed.");
        return;
      }
      setRawText("");
      onImported(data.imported + data.updated);
      onClose();
    } catch {
      setError("Network error while importing URLs.");
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
      <div className="w-full max-w-2xl rounded-2xl bg-white shadow-xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
              <Search className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Google Browser Backlink Finder
              </h2>
              <p className="text-xs text-slate-500">
                Search Google in your own Chrome browser without CAPTCHA blocks, then grab & audit links
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleImport} className="p-6 space-y-5 overflow-y-auto text-xs">
          {/* Step 1 */}
          <div className="space-y-2">
            <p className="font-semibold text-slate-900">
              Step 1: Open Google Search in your Chrome browser
            </p>
            <div className="flex flex-wrap gap-2">
              {queries.map((q) => (
                <a
                  key={q.query}
                  href={`https://www.google.com/search?q=${encodeURIComponent(q.query)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 font-medium text-indigo-700 hover:bg-indigo-100"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  {q.label}
                </a>
              ))}
            </div>
          </div>

          {/* Step 2 */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-900">
                Step 2: 1-Click Chrome Bookmarklet (optional)
              </span>
              <button
                type="button"
                onClick={copyBookmarklet}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100"
              >
                {copiedBookmarklet ? (
                  <Check className="h-3 w-3 text-emerald-600" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                {copiedBookmarklet ? "Copied Bookmarklet!" : "Copy Bookmarklet"}
              </button>
            </div>
            <p className="text-slate-600 leading-relaxed">
              Save this as a Chrome bookmark URL once—clicking it on any Google Search
              page copies all external referring URLs to your clipboard automatically.
            </p>
          </div>

          {/* Step 3 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="font-semibold text-slate-900">
                Step 3: Paste copied URLs (or raw links) below
              </label>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700">
                <Sparkles className="h-3 w-3" />
                {detectedUrls.length} external URLs detected
              </span>
            </div>
            <textarea
              rows={7}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={`Paste URLs from your Google Search tab here (one per line or mixed text)...\nhttps://partner-site.com/article-mentioning-${projectDomain}`}
              className="w-full rounded-xl border border-slate-300 bg-slate-50/60 p-3 font-mono text-xs text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          {error && (
            <div className="rounded-lg bg-rose-50 border border-rose-200 px-3.5 py-2 text-rose-700">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={importing || detectedUrls.length === 0}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {importing
                ? "Importing & Crawling..."
                : `Import & Audit ${detectedUrls.length} URL${
                    detectedUrls.length === 1 ? "" : "s"
                  }`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

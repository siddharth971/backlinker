"use client";

import { useState } from "react";
import { FileSpreadsheet, HelpCircle, Sparkles, Upload, X } from "lucide-react";

interface ImportModalProps {
  open: boolean;
  projectId: string;
  projectDomain: string;
  onClose: () => void;
  onImported: () => void;
}

export function ImportModal({
  open,
  projectId,
  projectDomain,
  onClose,
  onImported,
}: ImportModalProps) {
  const [rawText, setRawText] = useState("");
  const [runAudit, setRunAudit] = useState(true);
  const [showGuide, setShowGuide] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  function loadSampleCsv() {
    setRawText(
      `Referring Page URL,Target URL,Anchor Text,Domain Rating\n` +
        `https://www.iana.org/help/example-domains,https://${projectDomain}/,example domains,92\n` +
        `https://en.wikipedia.org/wiki/Example.com,https://${projectDomain}/,example.com,97`
    );
    setError(null);
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setRawText(text);
    setError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rawText, runAudit }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Import failed.");
        return;
      }
      setRawText("");
      onImported();
      onClose();
    } catch {
      setError("Network error during import.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
      <div className="w-full max-w-2xl rounded-2xl bg-white shadow-xl border border-slate-200 overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
              <FileSpreadsheet className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">Import Backlinks</h2>
              <p className="text-xs text-slate-500">
                Supports Ahrefs, Semrush, GSC CSVs, or plain referring URLs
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

        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100">
                <Upload className="h-3.5 w-3.5" />
                Upload CSV / TXT
                <input
                  type="file"
                  accept=".csv,.tsv,.txt"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>

              <button
                type="button"
                onClick={() => setShowGuide((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                <HelpCircle className="h-3.5 w-3.5 text-indigo-500" />
                How to get backlink URLs?
              </button>
            </div>

            <button
              type="button"
              onClick={loadSampleCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Insert Live Sample CSV
            </button>
          </div>

          {showGuide && (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-4 text-xs text-slate-700 space-y-2">
              <p className="font-semibold text-indigo-900">
                Where to find referring URLs for free:
              </p>
              <ul className="list-disc pl-4 space-y-1">
                <li>
                  <strong>Auto-Discover button:</strong> Close this modal and click{" "}
                  <strong>Auto-Discover</strong> in the header to scan your sitemap, extract
                  page content, and collect public backlinks automatically.
                </li>
                <li>
                  <strong>Google Search Console:</strong> Open <em>Links → External links → Top linking pages → Export CSV</em>.
                </li>
                <li>
                  <strong>Bing Webmaster Tools:</strong> Open <em>Backlinks → Download</em>.
                </li>
                <li>
                  <strong>Ahrefs / Moz Free Checkers:</strong> Export or copy the referring URLs and paste them below.
                </li>
              </ul>
            </div>
          )}

          <div>
            <textarea
              rows={8}
              required
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={`Paste CSV with headers (Referring Page URL, Target URL, Anchor Text, DR)\nOR one URL per line:\nhttps://partner-blog.com/post-1, https://${projectDomain}/guide`}
              className="w-full rounded-xl border border-slate-300 bg-slate-50/50 p-3.5 font-mono text-xs text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={runAudit}
              onChange={(e) => setRunAudit(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span>Run live HTTP crawl audit immediately after importing</span>
          </label>

          {error && (
            <div className="rounded-lg bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading || !rawText.trim()}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {loading
                ? runAudit
                  ? "Importing & Crawling..."
                  : "Importing..."
                : runAudit
                ? "Import & Run Audit"
                : "Import Backlinks"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

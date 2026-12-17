"use client";

import { useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  Mail,
  RefreshCw,
  Save,
  Wrench,
  X,
} from "lucide-react";
import { RelBadge, StatusBadge } from "./StatusBadge";
import type { BacklinkItem } from "./types";

interface BacklinkInspectorProps {
  backlink: BacklinkItem | null;
  projectDomain: string;
  onClose: () => void;
  onRecheck: (id: string) => Promise<void>;
  onUpdated: (updated: BacklinkItem) => void;
}

export function BacklinkInspector({
  backlink,
  projectDomain,
  onClose,
  onRecheck,
  onUpdated,
}: BacklinkInspectorProps) {
  const [notes, setNotes] = useState(backlink?.notes ?? "");
  const [redirectTarget, setRedirectTarget] = useState(
    backlink?.suggestedRedirectTarget ?? `https://${projectDomain}/`
  );
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (!backlink) return null;

  function copyText(key: string, text: string) {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  }

  async function handleRecheck() {
    if (!backlink) return;
    setChecking(true);
    try {
      await onRecheck(backlink.id);
    } finally {
      setChecking(false);
    }
  }

  async function handleSave() {
    if (!backlink) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/backlinks/${backlink.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          notes,
          suggestedRedirectTarget: redirectTarget,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        onUpdated(data.backlink);
      }
    } finally {
      setSaving(false);
    }
  }

  let brokenPath = "/";
  try {
    brokenPath = new URL(backlink.targetUrl).pathname;
  } catch {
    brokenPath = "/";
  }
  const nginxRule = `rewrite ^${brokenPath}$ ${redirectTarget} permanent;`;
  const htaccessRule = `Redirect 301 ${brokenPath} ${redirectTarget}`;

  const mailtoUrl =
    backlink.outreachSubject && backlink.outreachDraft
      ? `mailto:?subject=${encodeURIComponent(
          backlink.outreachSubject
        )}&body=${encodeURIComponent(backlink.outreachDraft)}`
      : null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30 backdrop-blur-xs">
      <div className="h-full w-full max-w-xl bg-white shadow-2xl border-l border-slate-200 flex flex-col">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-slate-200">
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <StatusBadge status={backlink.status} />
              <RelBadge relType={backlink.relType} />
              {typeof backlink.healthScore === "number" && (
                <span className="text-xs font-semibold text-slate-600">
                  Score: {backlink.healthScore}/100
                </span>
              )}
            </div>
            <h3 className="text-sm font-semibold text-slate-900 truncate">
              {backlink.sourceDomain}
            </h3>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={handleRecheck}
              disabled={checking}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} />
              {checking ? "Checking..." : "Re-check Live"}
            </button>
            <button
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Diagnosis */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <Wrench className="h-3.5 w-3.5 text-indigo-600" />
              Diagnosis & Recommended Fix
            </div>
            <p className="text-sm font-medium text-slate-900">
              {backlink.issueSummary ?? "Not audited yet. Click Re-check Live to inspect."}
            </p>
            {backlink.suggestedAction && (
              <p className="text-xs text-slate-600 leading-relaxed">
                {backlink.suggestedAction}
              </p>
            )}
          </div>

          {/* URL & HTTP Diagnostics */}
          <div className="space-y-3">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              HTTP & Link Diagnostics
            </h4>
            <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 text-xs">
              <div className="p-3 flex items-center justify-between gap-3">
                <span className="text-slate-500 shrink-0">Referring Page</span>
                <a
                  href={backlink.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-indigo-600 hover:underline truncate font-mono"
                >
                  {backlink.sourceUrl}
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
              </div>
              <div className="p-3 flex items-center justify-between gap-3">
                <span className="text-slate-500 shrink-0">Expected Target</span>
                <a
                  href={backlink.targetUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-slate-800 hover:underline truncate font-mono"
                >
                  {backlink.targetUrl}
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
              </div>
              {backlink.finalTargetUrl && backlink.finalTargetUrl !== backlink.targetUrl && (
                <div className="p-3 flex items-center justify-between gap-3">
                  <span className="text-slate-500 shrink-0">Final Destination</span>
                  <span className="text-sky-700 truncate font-mono">
                    {backlink.finalTargetUrl}
                  </span>
                </div>
              )}
              <div className="p-3 grid grid-cols-3 gap-2 bg-slate-50/50">
                <div>
                  <span className="block text-slate-400">Source HTTP</span>
                  <span className="font-semibold text-slate-800">
                    {backlink.sourceHttpStatus ?? "—"}
                  </span>
                </div>
                <div>
                  <span className="block text-slate-400">Target HTTP</span>
                  <span className="font-semibold text-slate-800">
                    {backlink.targetHttpStatus ?? "—"}
                  </span>
                </div>
                <div>
                  <span className="block text-slate-400">Crawl Latency</span>
                  <span className="font-semibold text-slate-800">
                    {backlink.responseTimeMs ? `${backlink.responseTimeMs} ms` : "—"}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Anchor & Surrounding Context */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Anchor & Page Context
            </h4>
            <div className="rounded-xl border border-slate-200 p-3.5 space-y-2 text-xs">
              <div className="flex flex-wrap gap-4">
                <div>
                  <span className="text-slate-400">Found Anchor: </span>
                  <span className="font-medium text-slate-900">
                    {backlink.foundAnchor ?? "Not found"}
                  </span>
                </div>
                {backlink.expectedAnchor && (
                  <div>
                    <span className="text-slate-400">Expected: </span>
                    <span className="font-medium text-slate-700">
                      {backlink.expectedAnchor}
                    </span>
                  </div>
                )}
              </div>
              {backlink.contextSnippet && (
                <p className="rounded-lg bg-slate-50 p-2.5 text-slate-600 italic leading-relaxed border border-slate-100">
                  &ldquo;{backlink.contextSnippet}&rdquo;
                </p>
              )}
            </div>
          </div>

          {/* 301 Redirect Fix Generator for Broken Target */}
          {backlink.status === "BROKEN_TARGET" && (
            <div className="space-y-2.5">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-rose-600">
                301 Redirect Equity Recovery
              </h4>
              <div className="rounded-xl border border-rose-200 bg-rose-50/40 p-4 space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Redirect Destination URL
                  </label>
                  <input
                    type="text"
                    value={redirectTarget}
                    onChange={(e) => setRedirectTarget(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900"
                  />
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-slate-500">Nginx Rule</span>
                    <button
                      onClick={() => copyText("nginx", nginxRule)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:underline"
                    >
                      {copiedKey === "nginx" ? (
                        <Check className="h-3 w-3" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      {copiedKey === "nginx" ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <pre className="rounded-lg bg-slate-900 p-2.5 text-[11px] text-slate-100 overflow-x-auto">
                    {nginxRule}
                  </pre>

                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] font-medium text-slate-500">
                      Apache .htaccess
                    </span>
                    <button
                      onClick={() => copyText("htaccess", htaccessRule)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:underline"
                    >
                      {copiedKey === "htaccess" ? (
                        <Check className="h-3 w-3" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      {copiedKey === "htaccess" ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <pre className="rounded-lg bg-slate-900 p-2.5 text-[11px] text-slate-100 overflow-x-auto">
                    {htaccessRule}
                  </pre>
                </div>
              </div>
            </div>
          )}

          {/* Outreach Email Reclamation Template */}
          {backlink.outreachDraft && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Reclamation Outreach Email
                </h4>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() =>
                      copyText(
                        "email",
                        `Subject: ${backlink.outreachSubject}\n\n${backlink.outreachDraft}`
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    {copiedKey === "email" ? (
                      <Check className="h-3 w-3 text-emerald-600" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    {copiedKey === "email" ? "Copied!" : "Copy Email"}
                  </button>
                  {mailtoUrl && (
                    <a
                      href={mailtoUrl}
                      className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-700"
                    >
                      <Mail className="h-3 w-3" />
                      Open Mail
                    </a>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2 text-xs">
                <div className="border-b border-slate-100 pb-2">
                  <span className="text-slate-400">Subject: </span>
                  <span className="font-medium text-slate-900">
                    {backlink.outreachSubject}
                  </span>
                </div>
                <pre className="whitespace-pre-wrap font-sans text-slate-700 leading-relaxed">
                  {backlink.outreachDraft}
                </pre>
              </div>
            </div>
          )}

          {/* Notes */}
          <div className="space-y-2">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Workflow Notes
            </h4>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Track outreach status, contact email, or redirect tickets..."
              className="w-full rounded-xl border border-slate-300 p-3 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
            <div className="flex justify-end">
              <button
                onClick={handleSave}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

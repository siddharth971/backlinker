"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, KeyRound, X } from "lucide-react";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}

export function SettingsModal({ open, onClose, onSaved }: SettingsModalProps) {
  const [serperApiKey, setSerperApiKey] = useState("");
  const [googleCseApiKey, setGoogleCseApiKey] = useState("");
  const [googleCseCx, setGoogleCseCx] = useState("");
  const [dataforseoLogin, setDataforseoLogin] = useState("");
  const [dataforseoPassword, setDataforseoPassword] = useState("");
  const [statusInfo, setStatusInfo] = useState<{
    hasSerperKey: boolean;
    hasDataforseo: boolean;
    hasGoogleCse: boolean;
    serperKeyMasked: string | null;
    googleCseKeyMasked: string | null;
    googleCseCx: string | null;
    dataforseoLogin: string | null;
  } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    fetch("/api/settings")
      .then((r) => r.json())
      .then((data) => {
        setStatusInfo(data);
        if (data.dataforseoLogin) setDataforseoLogin(data.dataforseoLogin);
        if (data.googleCseCx) setGoogleCseCx(data.googleCseCx);
      })
      .catch(() => {});
  }, [open]);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload: Record<string, string | null> = {};
      if (serperApiKey.trim()) payload.serperApiKey = serperApiKey.trim();
      if (googleCseApiKey.trim()) payload.googleCseApiKey = googleCseApiKey.trim();
      if (googleCseCx.trim()) payload.googleCseCx = googleCseCx.trim();
      if (dataforseoLogin.trim()) payload.dataforseoLogin = dataforseoLogin.trim();
      if (dataforseoPassword.trim()) {
        payload.dataforseoPassword = dataforseoPassword.trim();
      }

      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        setSerperApiKey("");
        setGoogleCseApiKey("");
        setDataforseoPassword("");
        onSaved();
        onClose();
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
      <div className="w-full max-w-lg rounded-2xl bg-white shadow-xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Web-Wide Discovery APIs
              </h2>
              <p className="text-xs text-slate-500">
                Connect Google Custom Search, Serper, or DataForSEO for hands-free Autopilot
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

        <form onSubmit={handleSubmit} className="p-6 space-y-4 text-xs overflow-y-auto">
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900">
                Serper.dev (Recommended — 2,500 free Google searches)
              </span>
              {statusInfo?.hasSerperKey && (
                <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Connected ({statusInfo.serperKeyMasked})
                </span>
              )}
            </div>
            <p className="text-slate-600 leading-relaxed">
              Open for new signups—Autopilot runs{" "}
              <code className="bg-white px-1 py-0.5 rounded border border-slate-200">
                &quot;yourdomain.com&quot; -site:yourdomain.com
              </code>{" "}
              automatically with zero CAPTCHAs.
            </p>
            <input
              type="password"
              value={serperApiKey}
              onChange={(e) => setSerperApiKey(e.target.value)}
              placeholder={
                statusInfo?.hasSerperKey
                  ? "Enter new key to replace existing..."
                  : "Paste Serper API key..."
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900">
                DataForSEO Backlinks API (Pay-as-you-go Index)
              </span>
              {statusInfo?.hasDataforseo && (
                <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Connected
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={dataforseoLogin}
                onChange={(e) => setDataforseoLogin(e.target.value)}
                placeholder="DataForSEO Login (email)"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
              />
              <input
                type="password"
                value={dataforseoPassword}
                onChange={(e) => setDataforseoPassword(e.target.value)}
                placeholder="DataForSEO API Password"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-700">
                Google Custom Search JSON API (Legacy — closed to new signups)
              </span>
              {statusInfo?.hasGoogleCse && (
                <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Connected ({statusInfo.googleCseKeyMasked})
                </span>
              )}
            </div>
            <p className="text-slate-500 leading-relaxed">
              Only for existing Google CSE customers (shutting down Jan 1, 2027). New
              users should use <strong>Serper.dev</strong> above or the{" "}
              <strong>Google Browser</strong> button.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="password"
                value={googleCseApiKey}
                onChange={(e) => setGoogleCseApiKey(e.target.value)}
                placeholder={
                  statusInfo?.hasGoogleCse
                    ? "Enter new API key to replace..."
                    : "Google API Key (existing users)"
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
              />
              <input
                type="text"
                value={googleCseCx}
                onChange={(e) => setGoogleCseCx(e.target.value)}
                placeholder="Search Engine ID (cx)"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save Keys & Re-Run Autopilot"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  Clock,
  Compass,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
  Globe,
  KeyRound,
  Layers,
  Link2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { BacklinkInspector } from "./BacklinkInspector";
import { GoogleBrowserModal } from "./GoogleBrowserModal";
import { ImportModal } from "./ImportModal";
import { ImprovementPipelineView } from "./ImprovementPipelineView";
import { LinkImproverView } from "./LinkImproverView";
import { NewProjectModal } from "./NewProjectModal";
import { SettingsModal } from "./SettingsModal";
import { SitePagesView } from "./SitePagesView";
import { RelBadge, StatusBadge } from "./StatusBadge";
import type {
  BacklinkItem,
  DiscoveryReportSummary,
  ProjectDetailResponse,
  ProjectSummary,
} from "./types";

const FILTER_TABS = [
  { key: "ALL", label: "All Links" },
  { key: "ISSUES", label: "Issues" },
  { key: "LIVE", label: "Live" },
  { key: "BROKEN_TARGET", label: "Broken Target" },
  { key: "LINK_REMOVED", label: "Removed" },
  { key: "NOFOLLOW_ONLY", label: "Nofollow" },
  { key: "REDIRECTED", label: "Redirected" },
  { key: "SOURCE_ERROR", label: "Source Error" },
  { key: "PENDING", label: "Pending" },
];

const AUTOPILOT_STEPS = [
  { key: "DISCOVERING_SITEMAP", label: "1. Find Sitemap" },
  { key: "ANALYZING_PAGES", label: "2. Analyze Page Content" },
  { key: "COLLECTING_BACKLINKS", label: "3. Collect Backlinks" },
  { key: "AUDITING_BACKLINKS", label: "4. Audit Links" },
  { key: "BUILDING_IMPROVEMENTS", label: "5. Improvement Engine" },
];

const ACTIVE_AUTOPILOT_STATUSES = new Set(AUTOPILOT_STEPS.map((s) => s.key));

export function DashboardClient() {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ProjectDetailResponse | null>(null);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState<
    "pipeline" | "backlinks" | "improve" | "pages" | "autopilot"
  >("pipeline");
  const [improveInitialUrl, setImproveInitialUrl] = useState<string | undefined>(
    undefined
  );
  const [auditing, setAuditing] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [quickDomain, setQuickDomain] = useState("");
  const [creatingQuick, setCreatingQuick] = useState(false);
  const [discoveryReport, setDiscoveryReport] =
    useState<DiscoveryReportSummary | null>(null);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [seedingDemo, setSeedingDemo] = useState(false);

  const [showNewProject, setShowNewProject] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showGoogleBrowser, setShowGoogleBrowser] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [inspectedBacklink, setInspectedBacklink] = useState<BacklinkItem | null>(
    null
  );
  const [toast, setToast] = useState<string | null>(null);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  }

  const fetchProjects = useCallback(async (preferredId?: string) => {
    try {
      const res = await fetch("/api/projects");
      const data = await res.json();
      const list: ProjectSummary[] = data.projects ?? [];
      setProjects(list);
      setSelectedProjectId((current) => {
        if (preferredId && list.some((p) => p.id === preferredId)) {
          return preferredId;
        }
        if (current && list.some((p) => p.id === current)) {
          return current;
        }
        return list[0]?.id ?? null;
      });
    } finally {
      setLoadingProjects(false);
    }
  }, []);

  const fetchProjectDetail = useCallback(
    async (projectId: string, status: string, q: string) => {
      setLoadingDetail(true);
      setDetailError(null);
      try {
        const params = new URLSearchParams();
        if (status !== "ALL") params.set("status", status);
        if (q.trim()) params.set("q", q.trim());
        const res = await fetch(`/api/projects/${projectId}?${params.toString()}`);
        if (res.ok) {
          const data: ProjectDetailResponse = await res.json();
          setDetail(data);
          setInspectedBacklink((prev) =>
            prev
              ? data.backlinks.find((b) => b.id === prev.id) ?? prev
              : null
          );
        } else {
          const errData = await res.json().catch(() => ({}));
          setDetailError(
            errData.error ??
              `Failed to load project (HTTP ${res.status}). Restart "npm run dev" if schema changed.`
          );
        }
      } catch {
        setDetailError("Network error while loading project dashboard.");
      } finally {
        setLoadingDetail(false);
      }
    },
    []
  );

  useEffect(() => {
    let active = true;
    fetch("/api/projects")
      .then((res) => res.json())
      .then((data) => {
        if (!active) return;
        const list: ProjectSummary[] = data.projects ?? [];
        setProjects(list);
        setSelectedProjectId((current) =>
          current && list.some((p) => p.id === current)
            ? current
            : list[0]?.id ?? null
        );
      })
      .finally(() => {
        if (active) setLoadingProjects(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedProjectId) {
      return;
    }
    const timer = setTimeout(() => {
      fetchProjectDetail(selectedProjectId, statusFilter, searchQuery);
    }, 120);
    return () => clearTimeout(timer);
  }, [selectedProjectId, statusFilter, searchQuery, fetchProjectDetail]);

  const currentAutopilotStatus = detail?.project.autopilotStatus ?? "IDLE";
  const isAutopilotRunning = ACTIVE_AUTOPILOT_STATUSES.has(currentAutopilotStatus);

  useEffect(() => {
    if (!selectedProjectId || !isAutopilotRunning) return;
    const interval = setInterval(() => {
      fetchProjectDetail(selectedProjectId, statusFilter, searchQuery);
      fetchProjects(selectedProjectId);
    }, 2000);
    return () => clearInterval(interval);
  }, [
    selectedProjectId,
    isAutopilotRunning,
    statusFilter,
    searchQuery,
    fetchProjectDetail,
    fetchProjects,
  ]);

  async function handleRunAudit(onlyPending = false) {
    if (!selectedProjectId) return;
    setAuditing(true);
    try {
      const res = await fetch(`/api/projects/${selectedProjectId}/audit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ onlyPending }),
      });
      const data = await res.json();
      if (res.ok) {
        const run = data.auditRun;
        showToast(
          `Audit completed: ${run.checkedCount} checked (${run.liveCount} live, ${run.issueCount} issues).`
        );
        await Promise.all([
          fetchProjects(selectedProjectId),
          fetchProjectDetail(selectedProjectId, statusFilter, searchQuery),
        ]);
      } else {
        showToast(data.error ?? "Audit failed.");
      }
    } finally {
      setAuditing(false);
    }
  }

  async function handleRecheckSingle(backlinkId: string) {
    setCheckingId(backlinkId);
    try {
      const res = await fetch(`/api/backlinks/${backlinkId}/check`, {
        method: "POST",
      });
      if (res.ok && selectedProjectId) {
        const data = await res.json();
        setInspectedBacklink((prev) =>
          prev?.id === backlinkId ? data.backlink : prev
        );
        showToast(`Re-checked ${data.backlink.sourceDomain}: ${data.backlink.status}`);
        await Promise.all([
          fetchProjects(selectedProjectId),
          fetchProjectDetail(selectedProjectId, statusFilter, searchQuery),
        ]);
      }
    } finally {
      setCheckingId(null);
    }
  }

  async function handleDeleteBacklink(backlinkId: string) {
    if (!selectedProjectId) return;
    const res = await fetch(`/api/backlinks/${backlinkId}`, { method: "DELETE" });
    if (res.ok) {
      if (inspectedBacklink?.id === backlinkId) {
        setInspectedBacklink(null);
      }
      await Promise.all([
        fetchProjects(selectedProjectId),
        fetchProjectDetail(selectedProjectId, statusFilter, searchQuery),
      ]);
    }
  }

  async function handleDeleteProject(projectId: string) {
    const res = await fetch(`/api/projects/${projectId}`, { method: "DELETE" });
    if (res.ok) {
      setInspectedBacklink(null);
      setDetail(null);
      await fetchProjects();
      showToast("Project deleted.");
    }
  }

  async function handleRunDiscover() {
    if (!selectedProjectId) return;
    setDiscovering(true);
    setDiscoveryReport(null);
    try {
      const res = await fetch(`/api/projects/${selectedProjectId}/discover`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ maxPages: 20, runAudit: true }),
      });
      const data = await res.json();
      if (res.ok) {
        setDiscoveryReport(data);
        showToast(
          `Explored ${data.pagesExplored} pages & collected ${data.newBacklinksImported} new backlinks.`
        );
        await Promise.all([
          fetchProjects(selectedProjectId),
          fetchProjectDetail(selectedProjectId, statusFilter, searchQuery),
        ]);
      } else {
        showToast(data.error ?? "Auto-discovery failed.");
      }
    } finally {
      setDiscovering(false);
    }
  }

  async function handleQuickStart(e: React.FormEvent) {
    e.preventDefault();
    if (!quickDomain.trim()) return;
    setCreatingQuick(true);
    try {
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: quickDomain.trim(),
          autopilotEnabled: true,
          autopilotIntervalMinutes: 360,
          autoStart: true,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setQuickDomain("");
        await fetchProjects(data.project.id);
        showToast("Autopilot started! Exploring sitemap & collecting backlinks automatically.");
      } else {
        showToast(data.error ?? "Could not start Autopilot.");
      }
    } finally {
      setCreatingQuick(false);
    }
  }

  async function handleStartAutopilotNow() {
    if (!selectedProjectId) return;
    const res = await fetch(`/api/projects/${selectedProjectId}/autopilot`, {
      method: "POST",
    });
    if (res.ok) {
      showToast("Autonomous pipeline started in the background.");
      await Promise.all([
        fetchProjects(selectedProjectId),
        fetchProjectDetail(selectedProjectId, statusFilter, searchQuery),
      ]);
    }
  }

  async function handleUpdateAutopilot(patch: {
    autopilotEnabled?: boolean;
    autopilotIntervalMinutes?: number;
  }) {
    if (!selectedProjectId) return;
    const res = await fetch(`/api/projects/${selectedProjectId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      await Promise.all([
        fetchProjects(selectedProjectId),
        fetchProjectDetail(selectedProjectId, statusFilter, searchQuery),
      ]);
      showToast("Autopilot schedule updated.");
    }
  }

  async function handleSeedDemo() {
    setSeedingDemo(true);
    try {
      const res = await fetch("/api/demo", { method: "POST" });
      if (res.ok) {
        const data = await res.json();
        await fetchProjects(data.project.id);
        showToast("Demo SEO project loaded with sample audit findings.");
      }
    } finally {
      setSeedingDemo(false);
    }
  }

  const summary = detail?.summary;
  const counts = summary?.statusCounts ?? {};
  const issueCount =
    (counts.BROKEN_TARGET ?? 0) +
    (counts.LINK_REMOVED ?? 0) +
    (counts.SOURCE_ERROR ?? 0) +
    (counts.NOFOLLOW_ONLY ?? 0) +
    (counts.REDIRECTED ?? 0);
  const liveCount = counts.LIVE ?? 0;
  const brokenTargetCount = counts.BROKEN_TARGET ?? 0;
  const pendingCount = counts.PENDING ?? 0;

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-slate-50">
      {/* Sidebar */}
      <aside className="w-full lg:w-72 bg-slate-900 text-slate-100 flex flex-col shrink-0">
        <div className="px-5 py-5 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500 text-white shadow-sm">
              <Link2 className="h-5 w-5" />
            </div>
            <div>
              <span className="text-base font-bold tracking-tight text-white">
                Backlinker
              </span>
              <span className="block text-[11px] text-slate-400">
                Link Health & Reclamation
              </span>
            </div>
          </div>
        </div>

        <div className="p-4 space-y-2">
          <button
            onClick={() => setShowNewProject(true)}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-3.5 py-2.5 text-sm font-medium text-white hover:bg-indigo-500 transition-colors"
          >
            <Plus className="h-4 w-4" />
            New Site Project
          </button>
          <button
            onClick={handleSeedDemo}
            disabled={seedingDemo}
            className="w-full flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800/60 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5 text-amber-400" />
            {seedingDemo ? "Loading Demo..." : "Load Demo Audit"}
          </button>
        </div>

        <div className="px-4 pb-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 px-2">
            Your Sites ({projects.length})
          </p>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 pb-4 space-y-1">
          {loadingProjects && projects.length === 0 ? (
            <div className="px-3 py-4 text-xs text-slate-400">Loading sites...</div>
          ) : projects.length === 0 ? (
            <div className="px-3 py-4 text-xs text-slate-400">
              No sites yet. Create a project or load the demo audit.
            </div>
          ) : (
            projects.map((p) => {
              const active = p.id === selectedProjectId;
              return (
                <div
                  key={p.id}
                  onClick={() => {
                    setSelectedProjectId(p.id);
                    setDetail(null);
                    setDetailError(null);
                    setStatusFilter("ALL");
                    setSearchQuery("");
                    setInspectedBacklink(null);
                    setDiscoveryReport(null);
                  }}
                  className={`group flex items-center justify-between rounded-xl px-3 py-2.5 cursor-pointer transition-colors ${
                    active
                      ? "bg-slate-800 text-white"
                      : "text-slate-300 hover:bg-slate-800/50 hover:text-white"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {ACTIVE_AUTOPILOT_STATUSES.has(p.autopilotStatus) ? (
                        <RefreshCw className="h-3.5 w-3.5 text-indigo-400 animate-spin shrink-0" />
                      ) : (
                        <Globe className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                      )}
                      <span className="text-sm font-medium truncate">{p.name}</span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-400 pl-5.5">
                      <span className="truncate">{p.domain}</span>
                      <span>•</span>
                      <span>{p.totalBacklinks} links</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {p.avgHealthScore !== null && (
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${
                          p.avgHealthScore >= 80
                            ? "bg-emerald-500/20 text-emerald-300"
                            : p.avgHealthScore >= 50
                            ? "bg-amber-500/20 text-amber-300"
                            : "bg-rose-500/20 text-rose-300"
                        }`}
                      >
                        {p.avgHealthScore}
                      </span>
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteProject(p.id);
                      }}
                      title="Delete project"
                      className="opacity-0 group-hover:opacity-100 rounded p-1 text-slate-400 hover:bg-slate-700 hover:text-rose-400 transition-opacity"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </nav>

        <div className="p-3 border-t border-slate-800">
          <button
            onClick={() => setShowSettings(true)}
            className="w-full flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800/60 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
          >
            <KeyRound className="h-3.5 w-3.5 text-indigo-400" />
            Discovery API Keys
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0 flex flex-col">
        {toast && (
          <div className="fixed bottom-5 right-5 z-50 rounded-xl bg-slate-900 text-white px-4 py-3 text-sm shadow-lg border border-slate-700 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
            <span>{toast}</span>
          </div>
        )}

        {!selectedProjectId ? (
          <div className="flex-1 flex items-center justify-center p-8">
            <div className="max-w-xl w-full rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs space-y-6">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
                <Bot className="h-7 w-7" />
              </div>
              <div className="space-y-2">
                <h1 className="text-xl font-bold text-slate-900">
                  Zero-Touch Autonomous SEO & Backlink Improver
                </h1>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Just enter your website domain once. Backlinker automatically finds
                  your sitemap, analyzes every page&apos;s content, collects backlinks,
                  audits them live, generates 301 & outreach fixes, and re-monitors on
                  autopilot.
                </p>
              </div>
              <form
                onSubmit={handleQuickStart}
                className="flex flex-col sm:flex-row gap-2.5 max-w-md mx-auto"
              >
                <input
                  type="text"
                  required
                  value={quickDomain}
                  onChange={(e) => setQuickDomain(e.target.value)}
                  placeholder="Enter your domain (e.g. example.com)"
                  className="flex-1 rounded-xl border border-slate-300 px-4 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
                <button
                  type="submit"
                  disabled={creatingQuick}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50 shrink-0"
                >
                  <Bot className="h-4 w-4" />
                  {creatingQuick ? "Starting..." : "Start Autopilot"}
                </button>
              </form>
              <div className="pt-1">
                <button
                  onClick={handleSeedDemo}
                  disabled={seedingDemo}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                  {seedingDemo ? "Loading..." : "Or Explore Demo Project"}
                </button>
              </div>
            </div>
          </div>
        ) : !detail ? (
          <div className="flex-1 flex items-center justify-center p-8">
            <div className="max-w-md w-full rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs space-y-4">
              {detailError ? (
                <>
                  <AlertTriangle className="h-10 w-10 text-rose-500 mx-auto" />
                  <h2 className="text-base font-semibold text-slate-900">
                    Could Not Load Project Dashboard
                  </h2>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {detailError}
                  </p>
                  <button
                    onClick={() =>
                      fetchProjectDetail(
                        selectedProjectId,
                        statusFilter,
                        searchQuery
                      )
                    }
                    className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-700"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Retry
                  </button>
                </>
              ) : (
                <>
                  <RefreshCw className="h-8 w-8 text-indigo-600 animate-spin mx-auto" />
                  <p className="text-sm font-medium text-slate-700">
                    Loading project dashboard...
                  </p>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="flex-1 p-6 lg:p-8 space-y-6 max-w-[1440px] w-full mx-auto">
            {/* Project Top Bar */}
            <header className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
              <div>
                <div className="flex items-center gap-2.5">
                  <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
                    {detail.project.name}
                  </h1>
                  <span className="rounded-full bg-indigo-50 px-3 py-0.5 text-xs font-medium text-indigo-700 border border-indigo-200">
                    {detail.project.domain}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  {detail.project.auditRuns[0]?.completedAt
                    ? `Last audited ${new Date(
                        detail.project.auditRuns[0].completedAt
                      ).toLocaleString()}`
                    : "No full audit run recorded yet"}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs shadow-2xs">
                  <button
                    onClick={() =>
                      handleUpdateAutopilot({
                        autopilotEnabled: !detail.project.autopilotEnabled,
                      })
                    }
                    className={`inline-flex items-center gap-1.5 font-semibold ${
                      detail.project.autopilotEnabled
                        ? "text-emerald-700"
                        : "text-slate-500"
                    }`}
                    title="Toggle autonomous background monitoring"
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        detail.project.autopilotEnabled
                          ? isAutopilotRunning
                            ? "bg-indigo-500 animate-ping"
                            : "bg-emerald-500"
                          : "bg-slate-300"
                      }`}
                    />
                    Autopilot {detail.project.autopilotEnabled ? "ON" : "OFF"}
                  </button>
                  <span className="text-slate-300">|</span>
                  <select
                    value={detail.project.autopilotIntervalMinutes}
                    onChange={(e) =>
                      handleUpdateAutopilot({
                        autopilotIntervalMinutes: Number(e.target.value),
                      })
                    }
                    className="bg-transparent text-slate-600 font-medium focus:outline-none cursor-pointer"
                  >
                    <option value={60}>1h</option>
                    <option value={360}>6h</option>
                    <option value={1440}>24h</option>
                  </select>
                </div>

                <button
                  onClick={handleStartAutopilotNow}
                  disabled={isAutopilotRunning || discovering || auditing}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 shadow-2xs disabled:opacity-50"
                >
                  {isAutopilotRunning ? (
                    <RefreshCw className="h-4 w-4 animate-spin" />
                  ) : (
                    <Bot className="h-4 w-4" />
                  )}
                  {isAutopilotRunning ? "Autopilot Running..." : "Run Full Autopilot"}
                </button>

                <button
                  onClick={() => setShowGoogleBrowser(true)}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 shadow-2xs"
                >
                  <Search className="h-4 w-4 text-indigo-500" />
                  Google Browser
                </button>

                <button
                  onClick={() => setShowImport(true)}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 shadow-2xs"
                >
                  <Upload className="h-4 w-4 text-slate-500" />
                  Import CSV
                </button>

                <button
                  onClick={() => handleRunAudit(false)}
                  disabled={auditing || isAutopilotRunning || summary?.total === 0}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 shadow-2xs disabled:opacity-50"
                >
                  {auditing ? (
                    <RefreshCw className="h-4 w-4 animate-spin" />
                  ) : (
                    <Play className="h-4 w-4 text-slate-500" />
                  )}
                  Re-Audit
                </button>

                {summary && summary.total > 0 && (
                  <a
                    href={`/api/projects/${detail.project.id}/export`}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-4 w-4 text-slate-500" />
                    CSV
                  </a>
                )}

                {brokenTargetCount > 0 && (
                  <a
                    href={`/api/projects/${detail.project.id}/export?format=redirects`}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-sm font-medium text-rose-700 hover:bg-rose-100"
                  >
                    <FileCode2 className="h-4 w-4" />
                    301 Rules ({brokenTargetCount})
                  </a>
                )}
              </div>
            </header>

            {/* Live Autonomous Progress Stepper */}
            {isAutopilotRunning && (
              <section className="rounded-2xl border border-indigo-200 bg-indigo-50/80 p-5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-sm font-semibold text-indigo-950">
                    <RefreshCw className="h-4 w-4 text-indigo-600 animate-spin" />
                    <span>Autopilot is working automatically...</span>
                  </div>
                  <span className="text-xs text-indigo-700 font-medium">
                    {detail.project.autopilotMessage}
                  </span>
                </div>
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
                  {AUTOPILOT_STEPS.map((step, idx) => {
                    const currentIdx = AUTOPILOT_STEPS.findIndex(
                      (s) => s.key === currentAutopilotStatus
                    );
                    const done = idx < currentIdx;
                    const active = idx === currentIdx;
                    return (
                      <div
                        key={step.key}
                        className={`rounded-xl border px-3 py-2 text-xs font-medium flex items-center gap-2 ${
                          active
                            ? "border-indigo-500 bg-white text-indigo-700 shadow-2xs"
                            : done
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                            : "border-indigo-100 bg-white/50 text-slate-400"
                        }`}
                      >
                        {done ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                        ) : active ? (
                          <RefreshCw className="h-3.5 w-3.5 text-indigo-600 animate-spin shrink-0" />
                        ) : (
                          <Clock className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span className="truncate">{step.label}</span>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Discovery Summary Banner */}
            {discoveryReport && (
              <section className="rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 font-semibold text-indigo-950">
                    <Compass className="h-4 w-4 text-indigo-600" />
                    <span>
                      Auto-Discovery Complete: {discoveryReport.pagesExplored} site pages
                      analyzed, {discoveryReport.backlinksFound} backlinks found (
                      {discoveryReport.newBacklinksImported} newly added & audited)
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-indigo-800">
                    <span>
                      Sitemap:{" "}
                      <span className="font-mono">
                        {discoveryReport.sitemapUrl ?? "Homepage internal crawl"}
                      </span>
                    </span>
                    {discoveryReport.sourceStats.map((s) => (
                      <span
                        key={s.source}
                        className="rounded-full bg-white/80 border border-indigo-200 px-2.5 py-0.5 text-[11px]"
                      >
                        {s.source}: <strong>{s.count}</strong>
                      </span>
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => setActiveTab("pages")}
                    className="rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-700"
                  >
                    View Page Content ({discoveryReport.pagesExplored})
                  </button>
                  <button
                    onClick={() => setDiscoveryReport(null)}
                    className="rounded-lg px-2 py-1.5 text-indigo-700 hover:bg-indigo-100"
                  >
                    Dismiss
                  </button>
                </div>
              </section>
            )}

            {/* KPI Cards */}
            <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Backlink Health Score</span>
                  <Activity className="h-4 w-4 text-indigo-500" />
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-3xl font-bold text-slate-900">
                    {summary?.avgHealthScore ?? "—"}
                  </span>
                  {summary?.avgHealthScore !== null && (
                    <span className="text-xs text-slate-400">/ 100</span>
                  )}
                </div>
                <div className="mt-3 h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      (summary?.avgHealthScore ?? 0) >= 80
                        ? "bg-emerald-500"
                        : (summary?.avgHealthScore ?? 0) >= 50
                        ? "bg-amber-500"
                        : "bg-rose-500"
                    }`}
                    style={{ width: `${summary?.avgHealthScore ?? 0}%` }}
                  />
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Healthy Dofollow Links</span>
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-3xl font-bold text-emerald-600">
                    {liveCount}
                  </span>
                  <span className="text-xs text-slate-500">
                    of {summary?.total ?? 0} tracked
                  </span>
                </div>
                <p className="mt-2 text-xs text-slate-500">
                  Passing full link equity to 200 OK targets
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Reclamation Opportunities</span>
                  <AlertTriangle className="h-4 w-4 text-rose-500" />
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-3xl font-bold text-rose-600">
                    {issueCount}
                  </span>
                  {brokenTargetCount > 0 && (
                    <span className="rounded-md bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700">
                      {brokenTargetCount} target 404
                    </span>
                  )}
                </div>
                <p className="mt-2 text-xs text-slate-500">
                  Click any issue row for 301 rules & outreach copy
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Pending Crawl Queue</span>
                  <RefreshCw className="h-4 w-4 text-slate-400" />
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-3xl font-bold text-slate-900">
                    {pendingCount}
                  </span>
                  <span className="text-xs text-slate-500">unchecked links</span>
                </div>
                {pendingCount > 0 ? (
                  <button
                    onClick={() => handleRunAudit(true)}
                    disabled={auditing}
                    className="mt-2 text-xs font-medium text-indigo-600 hover:underline"
                  >
                    Crawl pending links now →
                  </button>
                ) : (
                  <p className="mt-2 text-xs text-slate-500">All imported links audited</p>
                )}
              </div>
            </section>

            {/* Workspace Section Tabs */}
            <div className="flex items-center gap-2 border-b border-slate-200 pb-0.5 overflow-x-auto">
              <button
                onClick={() => setActiveTab("pipeline")}
                className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 -mb-px whitespace-nowrap transition-colors ${
                  activeTab === "pipeline"
                    ? "border-indigo-600 text-indigo-600"
                    : "border-transparent text-slate-500 hover:text-slate-800"
                }`}
              >
                <Layers className="h-4 w-4" />
                Improvement Pipeline
                <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-xs text-indigo-700 font-semibold">
                  {(detail.improvementTasks ?? []).filter((t) => t.status === "OPEN").length}
                </span>
              </button>

              <button
                onClick={() => setActiveTab("backlinks")}
                className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${
                  activeTab === "backlinks"
                    ? "border-indigo-600 text-indigo-600"
                    : "border-transparent text-slate-500 hover:text-slate-800"
                }`}
              >
                <Link2 className="h-4 w-4" />
                Backlinks Audit
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                  {summary?.total ?? 0}
                </span>
              </button>

              <button
                onClick={() => setActiveTab("improve")}
                className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${
                  activeTab === "improve"
                    ? "border-indigo-600 text-indigo-600"
                    : "border-transparent text-slate-500 hover:text-slate-800"
                }`}
              >
                <Sparkles className="h-4 w-4" />
                Improve a Link
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                  {detail.linkOptimizations?.length ?? 0}
                </span>
              </button>

              <button
                onClick={() => setActiveTab("pages")}
                className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${
                  activeTab === "pages"
                    ? "border-indigo-600 text-indigo-600"
                    : "border-transparent text-slate-500 hover:text-slate-800"
                }`}
              >
                <FileText className="h-4 w-4" />
                Sitemap & Page Content
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                  {detail.sitePages?.length ?? 0}
                </span>
              </button>

              <button
                onClick={() => setActiveTab("autopilot")}
                className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${
                  activeTab === "autopilot"
                    ? "border-indigo-600 text-indigo-600"
                    : "border-transparent text-slate-500 hover:text-slate-800"
                }`}
              >
                <Bot className="h-4 w-4" />
                Autopilot Log
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                  {detail.autopilotLogs?.length ?? 0}
                </span>
              </button>
            </div>

            {activeTab === "pipeline" ? (
              <ImprovementPipelineView
                projectId={detail.project.id}
                projectDomain={detail.project.domain}
                tasks={detail.improvementTasks ?? []}
                pipelineSummaryJson={detail.project.pipelineSummaryJson}
                anchorHealthJson={detail.project.anchorHealthJson}
                onRefresh={async () => {
                  await Promise.all([
                    fetchProjects(detail.project.id),
                    fetchProjectDetail(
                      detail.project.id,
                      statusFilter,
                      searchQuery
                    ),
                  ]);
                }}
              />
            ) : activeTab === "improve" ? (
              <LinkImproverView
                key={`${detail.project.id}-${improveInitialUrl ?? "default"}`}
                projectId={detail.project.id}
                projectDomain={detail.project.domain}
                optimizations={detail.linkOptimizations ?? []}
                sitePageUrls={(detail.sitePages ?? []).map((p) => p.url)}
                initialUrl={improveInitialUrl}
                onAnalyzed={async () => {
                  showToast("Target link analysis complete.");
                  await fetchProjectDetail(
                    detail.project.id,
                    statusFilter,
                    searchQuery
                  );
                }}
              />
            ) : activeTab === "autopilot" ? (
              <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-2xs">
                <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Autonomous Activity Log
                    </h2>
                    <p className="text-xs text-slate-500">
                      {detail.project.nextRunAt && detail.project.autopilotEnabled
                        ? `Next scheduled cycle: ${new Date(
                            detail.project.nextRunAt
                          ).toLocaleString()}`
                        : "Automatic background cycles run when Autopilot is ON"}
                    </p>
                  </div>
                  <button
                    onClick={handleStartAutopilotNow}
                    disabled={isAutopilotRunning}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    <Bot className="h-3.5 w-3.5" />
                    {isAutopilotRunning ? "Running..." : "Trigger Cycle Now"}
                  </button>
                </div>
                {(!detail.autopilotLogs || detail.autopilotLogs.length === 0) ? (
                  <div className="p-10 text-center text-xs text-slate-500">
                    No autonomous runs recorded yet. Click Trigger Cycle Now to start.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {detail.autopilotLogs.map((log) => (
                      <div
                        key={log.id}
                        className="px-5 py-3.5 flex items-start justify-between gap-4 text-xs"
                      >
                        <div className="flex items-start gap-3">
                          <span className="rounded-md bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 shrink-0">
                            {log.stage}
                          </span>
                          <span className="text-slate-800">{log.message}</span>
                        </div>
                        <span className="text-slate-400 whitespace-nowrap shrink-0">
                          {new Date(log.createdAt).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            ) : activeTab === "pages" ? (
              <SitePagesView
                pages={detail.sitePages ?? []}
                backlinks={detail.backlinks}
                sitemapUrl={detail.project.sitemapUrl}
                lastDiscoveredAt={detail.project.lastDiscoveredAt}
                discovering={discovering}
                onRunDiscover={handleRunDiscover}
                onFilterBacklinksForUrl={(pagePath) => {
                  setSearchQuery(pagePath);
                  setStatusFilter("ALL");
                  setActiveTab("backlinks");
                }}
                onImproveUrl={(pageUrl) => {
                  setImproveInitialUrl(pageUrl);
                  setActiveTab("improve");
                }}
              />
            ) : (
              <>
            {/* Analytics Strip: Link Attributes & Top Anchors */}
            {summary && summary.total > 0 && (
              <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-3">
                    Link Attribute Distribution
                  </h2>
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(summary.relCounts).length === 0 ? (
                      <span className="text-xs text-slate-400">
                        Run an audit to inspect rel=&quot;dofollow/nofollow&quot; attributes.
                      </span>
                    ) : (
                      Object.entries(summary.relCounts).map(([rel, count]) => (
                        <div
                          key={rel}
                          className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
                        >
                          <RelBadge relType={rel} />
                          <span className="font-semibold text-slate-800">{count}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-3">
                    Top Anchor Texts (Click to Filter)
                  </h2>
                  <div className="flex flex-wrap gap-2">
                    {summary.topAnchors.length === 0 ? (
                      <span className="text-xs text-slate-400">No anchor data yet.</span>
                    ) : (
                      summary.topAnchors.map((a) => (
                        <button
                          key={a.anchor}
                          onClick={() =>
                            setSearchQuery((prev) =>
                              prev === a.anchor ? "" : a.anchor
                            )
                          }
                          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors ${
                            searchQuery === a.anchor
                              ? "border-indigo-600 bg-indigo-50 text-indigo-700 font-medium"
                              : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                          }`}
                        >
                          <span className="truncate max-w-[180px]">{a.anchor}</span>
                          <span className="rounded-full bg-white px-1.5 py-0.2 text-[10px] font-semibold text-slate-500 border border-slate-200">
                            {a.count}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              </section>
            )}

            {/* Filter & Search Bar */}
            <section className="rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
              <div className="p-4 border-b border-slate-200 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 xl:pb-0">
                  {FILTER_TABS.map((tab) => {
                    const count =
                      tab.key === "ALL"
                        ? summary?.total ?? 0
                        : tab.key === "ISSUES"
                        ? issueCount
                        : counts[tab.key] ?? 0;
                    const active = statusFilter === tab.key;
                    return (
                      <button
                        key={tab.key}
                        onClick={() => setStatusFilter(tab.key)}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                          active
                            ? "bg-slate-900 text-white"
                            : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span
                          className={`rounded-full px-1.5 text-[10px] ${
                            active
                              ? "bg-slate-700 text-slate-200"
                              : "bg-white text-slate-500"
                          }`}
                        >
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="relative w-full xl:w-72 shrink-0">
                  <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter domain, URL, or anchor..."
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 pl-9 pr-3 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>
              </div>

              {/* Table */}
              {loadingDetail && !detail.backlinks.length ? (
                <div className="p-10 text-center text-sm text-slate-500">
                  Loading backlinks...
                </div>
              ) : detail.backlinks.length === 0 ? (
                <div className="p-10 text-center space-y-4 max-w-xl mx-auto">
                  {summary?.total === 0 ? (
                    <>
                      <div className="space-y-1.5">
                        <p className="text-sm font-semibold text-slate-900">
                          {detail.sitePages.length > 0
                            ? `Analyzed ${detail.sitePages.length} pages on ${detail.project.domain} — 0 public links found on free indexes`
                            : "No backlinks discovered yet."}
                        </p>
                        <p className="text-xs text-slate-600 leading-relaxed">
                          {detail.sitePages.length > 0
                            ? "Free public APIs (Wikipedia, Hacker News, StackOverflow, Reddit, GitHub) only index domains cited on those platforms. To auto-discover Google & web-wide backlinks for business domains, connect a free Serper.dev key (or DataForSEO), or upload a GSC/Ahrefs CSV."
                            : "Run Autopilot or import backlinks to begin auditing."}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                        {detail.sitePages.length > 0 && (
                          <button
                            onClick={() => setActiveTab("pages")}
                            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-700"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            View {detail.sitePages.length} Analyzed Pages
                          </button>
                        )}
                        <button
                          onClick={() => setShowGoogleBrowser(true)}
                          className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                        >
                          <Search className="h-3.5 w-3.5" />
                          Search Google in Browser
                        </button>
                        <button
                          onClick={() => setShowSettings(true)}
                          className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          Connect Google / Serper Key
                        </button>
                        <button
                          onClick={() => setShowImport(true)}
                          className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Upload className="h-3.5 w-3.5" />
                          Import GSC / CSV
                        </button>
                      </div>
                    </>
                  ) : (
                    <p className="text-sm font-medium text-slate-800">
                      No backlinks match the current filter.
                    </p>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        <th className="py-3 px-4">Referring Page</th>
                        <th className="py-3 px-4">Target & HTTP</th>
                        <th className="py-3 px-4">Anchor Text</th>
                        <th className="py-3 px-4">Attr</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {detail.backlinks.map((b) => (
                        <tr
                          key={b.id}
                          onClick={() => setInspectedBacklink(b)}
                          className="hover:bg-indigo-50/40 cursor-pointer transition-colors"
                        >
                          <td className="py-3.5 px-4 max-w-[280px]">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-slate-900 truncate">
                                {b.sourceDomain}
                              </span>
                              {b.domainRating !== null && (
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 border border-slate-200 shrink-0">
                                  DR {b.domainRating}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1 text-slate-500 truncate font-mono text-[11px]">
                              <span className="truncate">{b.sourceUrl}</span>
                              <a
                                href={b.sourceUrl}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="text-slate-400 hover:text-indigo-600 shrink-0"
                              >
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            </div>
                          </td>

                          <td className="py-3.5 px-4 max-w-[260px]">
                            <div className="font-mono text-[11px] text-slate-700 truncate">
                              {b.targetUrl}
                            </div>
                            <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500">
                              <span>Src: {b.sourceHttpStatus ?? "—"}</span>
                              <span>•</span>
                              <span
                                className={
                                  b.targetHttpStatus && b.targetHttpStatus >= 400
                                    ? "font-semibold text-rose-600"
                                    : ""
                                }
                              >
                                Tgt: {b.targetHttpStatus ?? "—"}
                              </span>
                              {b.finalTargetUrl &&
                                b.finalTargetUrl !== b.targetUrl && (
                                  <span className="inline-flex items-center gap-0.5 text-sky-600 truncate">
                                    <ArrowRight className="h-3 w-3 shrink-0" />
                                    Redirect
                                  </span>
                                )}
                            </div>
                          </td>

                          <td className="py-3.5 px-4 max-w-[220px]">
                            <div className="font-medium text-slate-800 truncate">
                              {b.foundAnchor || b.expectedAnchor || "—"}
                            </div>
                            {b.issueSummary && (
                              <p className="mt-0.5 text-[11px] text-slate-500 truncate">
                                {b.issueSummary}
                              </p>
                            )}
                          </td>

                          <td className="py-3.5 px-4">
                            <RelBadge relType={b.relType} />
                          </td>

                          <td className="py-3.5 px-4">
                            <div className="flex items-center gap-2">
                              <StatusBadge status={b.status} />
                              {typeof b.healthScore === "number" && (
                                <span className="text-[11px] font-semibold text-slate-500">
                                  {b.healthScore}
                                </span>
                              )}
                            </div>
                          </td>

                          <td
                            className="py-3.5 px-4 text-right whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center gap-1">
                              <button
                                onClick={() => handleRecheckSingle(b.id)}
                                disabled={checkingId === b.id}
                                title="Re-check live"
                                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-indigo-600 disabled:opacity-50"
                              >
                                <RefreshCw
                                  className={`h-3.5 w-3.5 ${
                                    checkingId === b.id ? "animate-spin" : ""
                                  }`}
                                />
                              </button>
                              <button
                                onClick={() => setInspectedBacklink(b)}
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                              >
                                Inspect
                              </button>
                              <button
                                onClick={() => handleDeleteBacklink(b.id)}
                                title="Remove backlink"
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
              </>
            )}
          </div>
        )}
      </main>

      <NewProjectModal
        open={showNewProject}
        onClose={() => setShowNewProject(false)}
        onCreated={(id) => {
          fetchProjects(id);
          showToast("Site added—Autopilot is running automatically.");
        }}
      />

      <SettingsModal
        open={showSettings}
        onClose={() => setShowSettings(false)}
        onSaved={async () => {
          showToast("API keys saved! Re-running Autopilot...");
          if (selectedProjectId) {
            await handleStartAutopilotNow();
          }
        }}
      />

      {detail && (
        <GoogleBrowserModal
          open={showGoogleBrowser}
          projectId={detail.project.id}
          projectName={detail.project.name}
          projectDomain={detail.project.domain}
          onClose={() => setShowGoogleBrowser(false)}
          onImported={async (count) => {
            showToast(`Imported & audited ${count} URL(s) from Google Search.`);
            await Promise.all([
              fetchProjects(detail.project.id),
              fetchProjectDetail(detail.project.id, statusFilter, searchQuery),
            ]);
          }}
        />
      )}

      {detail && (
        <ImportModal
          open={showImport}
          projectId={detail.project.id}
          projectDomain={detail.project.domain}
          onClose={() => setShowImport(false)}
          onImported={async () => {
            showToast("Backlinks imported.");
            await Promise.all([
              fetchProjects(detail.project.id),
              fetchProjectDetail(detail.project.id, statusFilter, searchQuery),
            ]);
          }}
        />
      )}

      <SettingsModal
        open={showSettings}
        onClose={() => setShowSettings(false)}
        onSaved={async () => {
          showToast("API keys saved! Re-running Autopilot...");
          if (selectedProjectId) {
            await handleStartAutopilotNow();
          }
        }}
      />

      {detail && (
        <BacklinkInspector
          key={inspectedBacklink?.id ?? "none"}
          backlink={inspectedBacklink}
          projectDomain={detail.project.domain}
          onClose={() => setInspectedBacklink(null)}
          onRecheck={handleRecheckSingle}
          onUpdated={async (updated) => {
            setInspectedBacklink(updated);
            showToast("Changes saved.");
            await fetchProjectDetail(detail.project.id, statusFilter, searchQuery);
          }}
        />
      )}
    </div>
  );
}

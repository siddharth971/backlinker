"use client";

import { useState } from "react";
import {
  Activity,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Flame,
  Layers,
  Play,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import type {
  AnchorHealthSummary,
  ImprovementTaskItem,
  PipelineSummary,
} from "./types";

interface ImprovementPipelineViewProps {
  projectId: string;
  projectDomain: string;
  tasks: ImprovementTaskItem[];
  pipelineSummaryJson: string | null;
  anchorHealthJson: string | null;
  onRefresh: () => Promise<void>;
}

const CATEGORY_LABELS: Record<string, string> = {
  FIX_BROKEN_TARGET_301: "301 Redirect",
  RECLAIM_LOST_LINK: "Reclaim Link",
  UPGRADE_NOFOLLOW: "Dofollow Upgrade",
  FLATTEN_REDIRECT: "Redirect Cleanup",
  ADD_INTERNAL_LINK: "Internal Link",
  FIX_BROKEN_OUTBOUND: "Broken Outbound",
  UPGRADE_LINKABLE_ASSET: "Content Upgrade",
  DIVERSIFY_ANCHORS: "Anchor Health",
  PITCH_UNLINKED_MENTION: "Brand Mention",
  OUTREACH_PROSPECT: "Link Prospect",
};

function safeParseJson<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function ImprovementPipelineView({
  projectId,
  projectDomain,
  tasks,
  pipelineSummaryJson,
  anchorHealthJson,
  onRefresh,
}: ImprovementPipelineViewProps) {
  const [running, setRunning] = useState(false);
  const [filter, setFilter] = useState<"OPEN" | "ALL" | "HIGH" | "DONE">("OPEN");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [updatingTaskId, setUpdatingTaskId] = useState<string | null>(null);

  const pipelineSummary = safeParseJson<PipelineSummary>(pipelineSummaryJson);
  const anchorHealth = safeParseJson<AnchorHealthSummary>(anchorHealthJson);

  async function handleRunPipeline() {
    setRunning(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/pipeline`, {
        method: "POST",
      });
      if (res.ok) {
        await onRefresh();
      }
    } finally {
      setRunning(false);
    }
  }

  async function handleToggleTask(task: ImprovementTaskItem) {
    setUpdatingTaskId(task.id);
    const nextStatus = task.status === "DONE" ? "OPEN" : "DONE";
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (res.ok) {
        await onRefresh();
      }
    } finally {
      setUpdatingTaskId(null);
    }
  }

  function copyPayload(id: string, text: string) {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  }

  const openTasks = tasks.filter((t) => t.status === "OPEN");
  const doneTasks = tasks.filter((t) => t.status === "DONE");
  const highTasks = openTasks.filter((t) => t.priority === "HIGH");

  const visibleTasks = tasks.filter((t) => {
    if (filter === "OPEN") return t.status === "OPEN";
    if (filter === "HIGH") return t.status === "OPEN" && t.priority === "HIGH";
    if (filter === "DONE") return t.status === "DONE";
    return true;
  });

  const stages = pipelineSummary?.stages;

  return (
    <div className="space-y-6">
      {/* Engine Control & 6-Stage Pipeline Overview */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Layers className="h-4 w-4 text-indigo-600" />
              Backlink Improvement Engine & Pipeline
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Runs automatically inside Autopilot (or on demand) across internal
              links, broken outbound links, anchor diversity, unlinked mentions &
              301/outreach fixes for {projectDomain}.
            </p>
          </div>

          <button
            onClick={handleRunPipeline}
            disabled={running}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50 shrink-0"
          >
            {running ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            {running ? "Running Engine..." : "Run Improvement Engine"}
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2.5 text-xs">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <span className="block text-[10px] font-semibold uppercase text-slate-400">
              1. Site Pages
            </span>
            <span className="mt-1 block text-lg font-bold text-slate-900">
              {stages?.pagesAnalyzed ?? 0}
            </span>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <span className="block text-[10px] font-semibold uppercase text-slate-400">
              2. Backlinks Audited
            </span>
            <span className="mt-1 block text-lg font-bold text-slate-900">
              {stages?.backlinksAudited ?? 0}
            </span>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <span className="block text-[10px] font-semibold uppercase text-slate-400">
              3. Internal Graph
            </span>
            <span className="mt-1 block text-lg font-bold text-indigo-700">
              +{stages?.missingInternalLinks ?? 0} wins
            </span>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <span className="block text-[10px] font-semibold uppercase text-slate-400">
              4. Outbound 404s
            </span>
            <span className="mt-1 block text-lg font-bold text-rose-600">
              {stages?.brokenOutboundLinks ?? 0}
            </span>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <span className="block text-[10px] font-semibold uppercase text-slate-400">
              5. Mentions / Prospects
            </span>
            <span className="mt-1 block text-lg font-bold text-emerald-700">
              {stages?.prospectsFound ?? 0}
            </span>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <span className="block text-[10px] font-semibold uppercase text-slate-400">
              6. Action Queue
            </span>
            <span className="mt-1 block text-lg font-bold text-slate-900">
              {openTasks.length} open
            </span>
          </div>
        </div>
      </section>

      {/* Anchor Diversity & Risk Meter */}
      {anchorHealth && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              <span>Anchor Text Diversity Score: {anchorHealth.diversityScore}/100</span>
            </div>
            <p className="text-xs text-slate-500">
              {anchorHealth.warning ??
                (anchorHealth.totalWithAnchor > 0
                  ? "Healthy anchor text distribution across branded, URL, and descriptive links."
                  : "No anchor text data collected yet.")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs shrink-0">
            <span className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1">
              Branded: <strong>{anchorHealth.brandedCount}</strong>
            </span>
            <span className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1">
              Naked URL: <strong>{anchorHealth.nakedUrlCount}</strong>
            </span>
            <span className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1">
              Descriptive: <strong>{anchorHealth.descriptiveCount}</strong>
            </span>
            <span className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1">
              Generic: <strong>{anchorHealth.genericCount}</strong>
            </span>
          </div>
        </section>
      )}

      {/* Prioritized Action Queue */}
      <section className="rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            {(
              [
                { key: "OPEN", label: `Open Tasks (${openTasks.length})` },
                { key: "HIGH", label: `High Impact (${highTasks.length})` },
                { key: "DONE", label: `Completed (${doneTasks.length})` },
                { key: "ALL", label: `All (${tasks.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                onClick={() => setFilter(tab.key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  filter === tab.key
                    ? "bg-slate-900 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {pipelineSummary?.lastRunAt && (
            <span className="text-[11px] text-slate-400">
              Engine updated {new Date(pipelineSummary.lastRunAt).toLocaleString()}
            </span>
          )}
        </div>

        {visibleTasks.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <Activity className="h-8 w-8 text-slate-300 mx-auto" />
            <p className="text-sm font-medium text-slate-700">
              {tasks.length === 0
                ? "No improvement tasks generated yet."
                : "No tasks in this filter."}
            </p>
            {tasks.length === 0 && (
              <button
                onClick={handleRunPipeline}
                disabled={running}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-700"
              >
                <Play className="h-3.5 w-3.5" />
                Run Improvement Engine Now
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {visibleTasks.map((task) => {
              const isDone = task.status === "DONE";
              return (
                <div
                  key={task.id}
                  className={`p-5 flex flex-col lg:flex-row lg:items-start justify-between gap-4 transition-colors ${
                    isDone ? "bg-slate-50/70 opacity-75" : "bg-white"
                  }`}
                >
                  <div className="space-y-2 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                          task.priority === "HIGH"
                            ? "bg-rose-100 text-rose-700"
                            : task.priority === "MEDIUM"
                            ? "bg-amber-100 text-amber-700"
                            : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {task.priority === "HIGH" && <Flame className="h-3 w-3" />}
                        {task.priority} ({task.impactScore})
                      </span>
                      <span className="rounded-md bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                        {CATEGORY_LABELS[task.category] ?? task.category}
                      </span>
                      <h3
                        className={`text-sm font-semibold ${
                          isDone ? "line-through text-slate-500" : "text-slate-900"
                        }`}
                      >
                        {task.title}
                      </h3>
                    </div>

                    <p className="text-xs text-slate-600 leading-relaxed">
                      {task.description}
                    </p>

                    <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-500">
                      {task.sourceUrl && (
                        <a
                          href={task.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-indigo-600 hover:underline truncate max-w-xs"
                        >
                          From: {task.sourceUrl}
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      )}
                      {task.targetUrl && (
                        <a
                          href={task.targetUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-slate-600 hover:underline truncate max-w-xs"
                        >
                          Target: {task.targetUrl}
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      )}
                    </div>

                    {task.actionPayload && (
                      <pre className="mt-2 rounded-xl bg-slate-900 text-slate-100 p-3 text-[11px] overflow-x-auto whitespace-pre-wrap font-mono">
                        {task.actionPayload}
                      </pre>
                    )}
                  </div>

                  <div className="flex lg:flex-col items-center lg:items-end gap-2 shrink-0">
                    {task.actionPayload && (
                      <button
                        onClick={() => copyPayload(task.id, task.actionPayload!)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                      >
                        {copiedId === task.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copiedId === task.id
                          ? "Copied!"
                          : task.actionLabel || "Copy Action"}
                      </button>
                    )}

                    <button
                      onClick={() => handleToggleTask(task)}
                      disabled={updatingTaskId === task.id}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                        isDone
                          ? "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                          : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {isDone ? "Reopen" : "Mark Done"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

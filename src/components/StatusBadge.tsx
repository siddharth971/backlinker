"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CornerUpRight,
  Link2Off,
  ShieldAlert,
  XCircle,
} from "lucide-react";

const STATUS_CONFIG: Record<
  string,
  { label: string; badgeClass: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  LIVE: {
    label: "Live",
    badgeClass: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/20",
    Icon: CheckCircle2,
  },
  BROKEN_TARGET: {
    label: "Broken Target",
    badgeClass: "bg-rose-50 text-rose-700 ring-1 ring-rose-600/20",
    Icon: AlertTriangle,
  },
  LINK_REMOVED: {
    label: "Link Removed",
    badgeClass: "bg-red-50 text-red-700 ring-1 ring-red-600/20",
    Icon: Link2Off,
  },
  SOURCE_ERROR: {
    label: "Source Error",
    badgeClass: "bg-slate-100 text-slate-700 ring-1 ring-slate-500/20",
    Icon: XCircle,
  },
  REDIRECTED: {
    label: "Redirected",
    badgeClass: "bg-sky-50 text-sky-700 ring-1 ring-sky-600/20",
    Icon: CornerUpRight,
  },
  NOFOLLOW_ONLY: {
    label: "Nofollow",
    badgeClass: "bg-amber-50 text-amber-700 ring-1 ring-amber-600/20",
    Icon: ShieldAlert,
  },
  PENDING: {
    label: "Pending",
    badgeClass: "bg-slate-100 text-slate-600 ring-1 ring-slate-300",
    Icon: Clock,
  },
};

export function StatusBadge({ status }: { status: string }) {
  const cfg = STATUS_CONFIG[status] ?? STATUS_CONFIG.PENDING!;
  const { Icon } = cfg;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${cfg.badgeClass}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      {cfg.label}
    </span>
  );
}

export function RelBadge({ relType }: { relType: string | null }) {
  if (!relType) {
    return <span className="text-xs text-slate-400">—</span>;
  }
  const isDofollow = relType === "dofollow";
  return (
    <span
      className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ${
        isDofollow
          ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
          : "bg-amber-50 text-amber-700 border border-amber-200"
      }`}
    >
      {relType}
    </span>
  );
}

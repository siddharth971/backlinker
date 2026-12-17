"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  Bot,
  Compass,
  FileBarChart2,
  Globe,
  LayoutDashboard,
  Link2,
  Network,
  SearchCheck,
  Send,
  Settings,
  ShieldCheck,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/components/providers/AppProviders";

export const SIDEBAR_ITEMS = [
  { href: "/overview", label: "Overview", icon: LayoutDashboard },
  { href: "/websites", label: "Websites", icon: Globe },
  { href: "/seo-audit", label: "SEO Audit", icon: SearchCheck },
  { href: "/backlinks", label: "Backlinks", icon: Link2 },
  { href: "/referring-domains", label: "Referring Domains", icon: Network },
  { href: "/opportunities", label: "Opportunities", icon: Compass },
  { href: "/competitors", label: "Competitors", icon: Users },
  { href: "/submissions", label: "Submissions", icon: Send },
  { href: "/automation", label: "Automation", icon: Bot },
  { href: "/reports", label: "Reports", icon: FileBarChart2 },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { user } = useAuth();

  return (
    <aside className="flex h-full w-64 flex-col border-r border-border bg-card">
      <div className="flex h-16 items-center gap-2.5 border-b border-border px-5">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <Activity className="h-4 w-4" />
        </div>
        <div>
          <p className="text-sm font-semibold tracking-tight">LinkPilot</p>
          <p className="text-[11px] text-muted-foreground">
            Self-Hosted SEO Intelligence
          </p>
        </div>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {SIDEBAR_ITEMS.map((item) => {
          const Icon = item.icon;
          const active =
            pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                active
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </Link>
          );
        })}

        {user?.is_super_admin && (
          <div className="pt-4">
            <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Platform
            </p>
            <Link
              href="/admin"
              onClick={onNavigate}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                pathname.startsWith("/admin")
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
            >
              <ShieldCheck className="h-4 w-4 shrink-0" />
              <span>Super Admin</span>
            </Link>
          </div>
        )}
      </nav>

      <div className="border-t border-border p-4 text-xs text-muted-foreground">
        <p className="font-medium text-foreground">Zero External AI/SEO APIs</p>
        <p className="mt-0.5">
          All discovery, crawling, and scoring run locally.
        </p>
      </div>
    </aside>
  );
}

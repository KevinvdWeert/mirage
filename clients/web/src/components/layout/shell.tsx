"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Crosshair, Gauge, LayoutDashboard, MessageSquare, Settings, type LucideIcon } from "lucide-react";
import "@/components/workspace/workspace.css";

const SECTIONS = [
  ["", "Overview"], ["/plan", "Plan"], ["/timeline", "Timeline"], ["/documents", "Documents"], ["/findings", "Findings"], ["/graph", "Graph"],
] as const;

function RailLink({ href, label, icon: Icon, active }: { href: string; label: string; icon: LucideIcon; active: boolean }) {
  return (
    <Link className="ws-icon" href={href} aria-label={label} title={label} aria-current={active ? "page" : undefined}>
      <Icon size={19} aria-hidden />
    </Link>
  );
}

/** The frame around every page outside the workspace: same scene, rail and glass. */
export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [engagements, setEngagements] = useState<Array<{ id: string; name: string }>>([]);
  const match = pathname.match(/^\/engagements\/([^/]+)(\/[^/]+)?/);
  const engagementId = match && match[1] !== "new" ? match[1] : null;
  const section = match?.[2] ?? "";

  useEffect(() => {
    const abort = new AbortController();
    fetch("/api/engagements", { signal: abort.signal }).then(async (response) => {
      if (response.ok) setEngagements(await response.json() as Array<{ id: string; name: string }>);
    }).catch(() => {});
    return () => abort.abort();
  }, [engagementId]);

  return (
    <div className="ws dark">
      <nav className="ws-nav" aria-label="Main">
        <RailLink href={engagementId ? `/workspace/${engagementId}` : "/workspace"} label="Workspace" icon={MessageSquare} active={false} />
        <RailLink href="/dashboard" label="Dashboard" icon={LayoutDashboard} active={pathname === "/dashboard"} />
        <RailLink href="/engagements" label="Engagements" icon={Crosshair} active={pathname.startsWith("/engagements")} />
        <RailLink href="/usage" label="Usage" icon={Gauge} active={pathname === "/usage"} />
        <span className="ws-spacer" />
        <RailLink href="/settings" label="Settings" icon={Settings} active={pathname === "/settings"} />
      </nav>
      <div className="ws-surface ws-single">
        {engagementId && (
        <header className="ws-header ws-page-header">
          <div className="ws-title">
              <select aria-label="Engagement" value={engagementId} onChange={(event) => router.push(`/engagements/${event.target.value}${section}`)}>
                {!engagements.some((entry) => entry.id === engagementId) && <option value={engagementId}>Engagement</option>}
                {engagements.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
              </select>
          </div>
            <nav className="ws-modes" aria-label="Engagement pages">
              {SECTIONS.map(([path, label]) => (
                <Link key={path} href={`/engagements/${engagementId}${path}`} aria-current={section === path ? "page" : undefined}>{label}</Link>
              ))}
            </nav>
        </header>
        )}
        <main className="ws-page">{children}</main>
      </div>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Crosshair, Expand, FileSearch, Files as FilesIcon, Folder, Gauge, LayoutDashboard, ListChecks, PanelLeft, PanelRight, Plus, Radar, Search as SearchIcon, Settings, Shrink, SquarePen, SquareTerminal, Users, X, type LucideIcon } from "lucide-react";
import { ApprovalGate } from "@/components/streaming/approval-gate";
import { useDesktop } from "@/lib/desktop";
import type { EngagementTimes } from "@/lib/engagement-times";
import { planStatus, PLAN_STATUS } from "@/lib/objectives";
import { orderPlan } from "@/lib/plan-graph";
import { planRequest } from "@/lib/plan-documents";
import type { SearchEntry } from "@/lib/search";
import { agentName, currentActivity, terminalEntries } from "@/lib/workspace-run/timeline";
import type { RunMode, SpecialistItem } from "@/lib/workspace-run/types";
import { AgentAvatar } from "./agent-avatar";
import { BlueSensor, SensorCard } from "./blue-sensor";
import { ChatLane } from "./chat-lane";
import { Composer } from "./composer";
import { FileCard, Files, FileView, FindingCard, Findings, FindingView, ObjectiveView, Specialists, SpecialistView, Terminal, type Finding, type WorkspaceFile } from "./panels";
import { Plan, PlanGraph } from "./plan";
import { Search } from "./search";
import { useWorkspace } from "./use-workspace";
import "./workspace.css";

interface Engagement { id: string; name: string; targetValue: string }
type TabKind = "terminal" | "plan" | "objective" | "specialists" | "specialist" | "findings" | "finding" | "files" | "file" | "sensor";
interface Tab { kind: TabKind; ref?: string }

const TAB_ICON: Record<TabKind, LucideIcon> = {
  terminal: SquareTerminal, plan: ListChecks, objective: ListChecks, specialists: Users, specialist: Users,
  findings: FileSearch, finding: FileSearch, files: Folder, file: FilesIcon, sensor: Radar,
};
const TAB_NAME: Record<TabKind, string> = {
  terminal: "Terminal", plan: "OPPLAN", objective: "Objective", specialists: "Specialists", specialist: "Specialist",
  findings: "Findings", finding: "Finding", files: "Files", file: "File", sensor: "Sensor",
};
const OPENABLE: TabKind[] = ["terminal", "plan", "specialists", "findings", "files", "sensor"];
const MODES: RunMode[] = ["plan", "red", "blue"];
const REFRESH_MS = 10_000;
const keyOf = (tab: Tab) => `${tab.kind}:${tab.ref ?? ""}`;
const BLUE_REQUEST = "Go through the findings of this engagement. For each one, tell me how to detect it, which log shows it, how to fix it and how to check that the fix works.";

/** Other pages link to one objective or finding with ?open=kind:id. */
function linkedTab(value: string | null): Tab[] {
  const [, kind, ref] = /^(objective|finding):(.+)$/.exec(value ?? "") ?? [];
  return kind && ref ? [{ kind: kind as TabKind, ref }] : [];
}

/** Files the agent writes: findings, reports and everything else it saved. */
function useArtifacts(engagement: Engagement | undefined, running: boolean) {
  const [artifacts, setArtifacts] = useState<{ findings: Finding[]; files: WorkspaceFile[]; times: EngagementTimes | null }>({ findings: [], files: [], times: null });
  useEffect(() => {
    if (!engagement) return;
    const abort = new AbortController();
    const load = async () => {
      try {
        const [findings, files, times] = await Promise.all([
          fetch(`/api/engagements/${engagement.id}/findings`, { signal: abort.signal }),
          fetch(`/api/workspace/${encodeURIComponent(engagement.name)}/files`, { signal: abort.signal }),
          fetch(`/api/engagements/${engagement.id}/times`, { signal: abort.signal }),
        ]);
        if (!findings.ok || !files.ok) return;
        const { folders } = await files.json() as { folders: Array<{ files: WorkspaceFile[] }> };
        setArtifacts({ findings: await findings.json() as Finding[], files: folders.flatMap((folder) => folder.files), times: times.ok ? await times.json() as EngagementTimes : null });
      } catch { /* Keep what is shown; the next refresh tries again. */ }
    };
    void load();
    const timer = running ? setInterval(() => void load(), REFRESH_MS) : undefined;
    return () => { abort.abort(); clearInterval(timer); };
  }, [engagement, running]);
  return artifacts;
}

export function Workspace({ engagementId }: { engagementId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const query = useSearchParams();
  const conversationId = query.get("c");
  const { status, view, error, busy, run, stop, clearError } = useWorkspace(engagementId, conversationId);

  const [engagements, setEngagements] = useState<Engagement[]>([]);
  const [chosenMode, setChosenMode] = useState<RunMode | null>(() => MODES.find((entry) => entry === query.get("mode")) ?? null);
  const [drawer, setDrawer] = useState(false);
  const [tabs, setTabs] = useState<Tab[]>(() => linkedTab(query.get("open")));
  const [active, setActive] = useState<string | null>(() => tabs[0] ? keyOf(tabs[0]) : null);
  const [draft, setDraft] = useState(() => ({ text: planRequest((query.get("write") ?? "").split(",")), count: 0 }));
  const [focused, setFocused] = useState(false);
  const [adding, setAdding] = useState(false);
  const [searching, setSearching] = useState(false);
  const desktop = useDesktop();
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    fetch("/api/engagements", { signal: abort.signal }).then(async (response) => {
      if (response.ok) setEngagements(await response.json() as Engagement[]);
    }).catch(() => {});
    return () => abort.abort();
  }, []);

  const engagement = engagements.find((entry) => entry.id === engagementId);
  const conversation = status?.conversations.find((entry) => entry.id === conversationId);
  const mode: RunMode = conversation?.mode ?? chosenMode ?? (status && !status.scopeReady ? "plan" : "red");
  const artifacts = useArtifacts(engagement, view?.running ?? false);

  const items = useMemo(() => view?.items ?? [], [view]);
  // An open question is asked at the composer; do not show it twice.
  const asked = view?.question?.question;
  const shown = useMemo(() => {
    const last = items.at(-1);
    return asked && last?.kind === "agent" && last.text === asked ? items.slice(0, -1) : items;
  }, [items, asked]);
  const objectives = useMemo(() => view?.objectives ?? [], [view]);
  const specialists = useMemo(() => items.filter((item): item is SpecialistItem => item.kind === "specialist"), [items]);
  const commands = useMemo(() => terminalEntries(items), [items]);
  const reports = useMemo(() => artifacts.files.filter((file) => file.name.endsWith(".md") && (file.folder === "report" || (file.folder === "findings" && !artifacts.findings.some((finding) => `${finding.id}.md` === file.name)))), [artifacts]);

  const go = useCallback((id: string | null) => router.replace(id ? `${pathname}?c=${id}` : pathname, { scroll: false }), [pathname, router]);

  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "f") return;
      event.preventDefault();
      setSearching(true);
    };
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  }, []);

  // Land on the latest conversation once, then leave the choice to the operator.
  const landed = useRef(false);
  useEffect(() => {
    if (!status || landed.current) return;
    landed.current = true;
    // A prepared text belongs in a new conversation.
    if (conversationId || draft.text) return;
    // An objective belongs to the plan of Red, whatever was used last.
    const planned = query.get("open")?.startsWith("objective:") && status.conversations.find((entry) => entry.mode === "red");
    const latest = planned || status.conversations[0];
    if (latest) go(latest.id);
  }, [status, conversationId, draft, go, query]);

  function open(kind: TabKind, ref?: string) {
    const tab = { kind, ref };
    if (!tabs.length && document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
    setTabs((current) => {
      if (current.some((entry) => keyOf(entry) === keyOf(tab))) return current;
      // Walking through the plan keeps one tab instead of adding one per step.
      const reused = kind === "objective" ? current.findIndex((entry) => entry.kind === kind) : -1;
      return reused < 0 ? [...current, tab] : current.with(reused, tab);
    });
    setActive(keyOf(tab));
    setAdding(false);
  }
  function closeAll() {
    setTabs([]); setActive(null); setFocused(false); setAdding(false);
    requestAnimationFrame(() => opener.current?.focus());
  }
  function close(tab: Tab) {
    const rest = tabs.filter((entry) => keyOf(entry) !== keyOf(tab));
    if (!rest.length) { closeAll(); return; }
    setTabs(rest);
    if (active === keyOf(tab)) setActive(keyOf(rest[rest.length - 1]));
  }
  function switchMode(next: RunMode) {
    if (next === mode) return;
    setChosenMode(next);
    go(status?.conversations.find((entry) => entry.mode === next)?.id ?? null);
  }
  function startNew() {
    setChosenMode(mode);
    setDrawer(false);
    go(null);
  }
  async function runAction(action: "message" | "answer" | "resume", value?: string | string[]) {
    const id = await run(mode, action, value);
    if (id && id !== conversationId) go(id);
    return id !== null;
  }

  const tab = tabs.find((entry) => keyOf(entry) === active);
  const label = (entry: Tab) => {
    if (entry.kind === "specialist") return agentName(specialists.find((item) => item.id === entry.ref)?.agent ?? "");
    if (entry.kind === "file") return entry.ref?.split("/").at(-1) ?? "File";
    return TAB_NAME[entry.kind];
  };

  function panel(entry: Tab): React.ReactNode {
    switch (entry.kind) {
      case "terminal": return <Terminal entries={commands} limit={200} />;
      case "plan": return <Plan objectives={objectives} findings={artifacts.findings} times={artifacts.times} running={view?.running ?? false} onSelect={(id) => open("objective", id)} />;
      case "specialists": return <Specialists items={specialists} onOpen={(id) => open("specialist", id)} />;
      case "findings": return <Findings engagementId={engagementId} findings={artifacts.findings} reports={reports} onFinding={(id) => open("finding", id)} onFile={(path) => open("file", path)} />;
      case "sensor": return <BlueSensor />;
      case "files": return <Files files={artifacts.files} onOpen={(path) => open("file", path)} />;
      case "file": return engagement && entry.ref ? <FileView engagement={engagement.name} path={entry.ref} /> : null;
      case "objective": { const found = objectives.find((item) => item.id === entry.ref); return found ? <ObjectiveView objective={found} objectives={objectives} findings={artifacts.findings} worked={artifacts.times?.objectives[found.id]} onSelect={(id) => open("objective", id)} onFinding={(id) => open("finding", id)} onPlan={() => open("plan")} /> : <p className="ws-empty">This objective is not in the current plan.</p>; }
      case "specialist": { const found = specialists.find((item) => item.id === entry.ref); return found ? <SpecialistView item={found} /> : <p className="ws-empty">This specialist belongs to another conversation.</p>; }
      case "finding": { const found = artifacts.findings.find((item) => item.id === entry.ref); return found ? <FindingView finding={found} objectives={objectives} onObjective={(id) => open("objective", id)} /> : <p className="ws-empty">This finding is no longer available.</p>; }
    }
  }

  function searchable(): SearchEntry[] {
    return [
      ...orderPlan(objectives).objectives.map((item) => ({ key: `objective:${item.id}`, group: "Objectives", title: item.title, detail: PLAN_STATUS[planStatus(item)], text: [item.description, item.outcome, item.notes].join(" ") })),
      ...artifacts.findings.map((item) => ({ key: `finding:${item.id}`, group: "Findings", title: item.title, detail: item.severity.charAt(0).toUpperCase() + item.severity.slice(1), text: [item.id, item.description, item.evidence, item.remediation].join(" ") })),
      ...artifacts.files.map((item) => ({ key: `file:${item.path}`, group: "Files", title: item.name, detail: item.path })),
      ...specialists.map((item) => ({ key: `specialist:${item.id}`, group: "Specialists", title: item.title || agentName(item.agent), detail: agentName(item.agent), text: item.brief })),
      ...(status?.conversations ?? []).map((item) => ({ key: `conversation:${item.id}`, group: "Conversations", title: item.title, detail: item.id === conversationId ? "Open now" : undefined })),
      ...shown.flatMap((item) => (item.kind === "user" || item.kind === "agent" ? [{ key: `message:${item.id}`, group: "In this conversation", title: item.kind === "user" ? "You" : "Mirage", text: item.text, detail: undefined }] : [])).reverse(),
    ];
  }
  function choose(key: string) {
    const at = key.indexOf(":");
    const kind = key.slice(0, at), ref = key.slice(at + 1);
    setSearching(false);
    if (kind === "conversation") { setDrawer(false); go(ref); return; }
    if (kind !== "message") { open(kind as TabKind, ref); return; }
    setFocused(false);
    // A narrow window shows either the conversation or a panel.
    if (matchMedia("(max-width: 1180px)").matches) closeAll();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const row = document.querySelector(`[data-message="${CSS.escape(ref)}"]`);
      row?.scrollIntoView({ block: "center" });
      row?.animate([{ backgroundColor: "rgb(255 255 255 / 0.16)" }, { backgroundColor: "transparent" }], { duration: 1800 });
    }));
  }

  const running = specialists.filter((item) => item.status === "running").length;
  const recent = specialists.filter((item, index) => specialists.findIndex((other) => other.agent === item.agent) === index).slice(0, 4);
  const findingCount = artifacts.findings.length + reports.length;
  const modeHint = (entry: RunMode) => entry === "blue" && !status?.blueAvailable ? "The agent backend has no Blue agent yet. Update the backend first."
    : entry === "red" && !status?.scopeReady ? "Red needs an enforced scope" : undefined;

  return (
    <div className="ws dark" onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented) { if (drawer) setDrawer(false); else if (tabs.length) closeAll(); } }}>
      <nav className="ws-nav" aria-label="Workspace">
        <button type="button" className="ws-icon" aria-label="Conversations" title="Conversations" aria-expanded={drawer} onClick={() => setDrawer(!drawer)}><PanelLeft size={19} aria-hidden /></button>
        <button type="button" className="ws-icon" aria-label="New conversation" title="New conversation" onClick={startNew}><SquarePen size={19} aria-hidden /></button>
        <button type="button" className="ws-icon" aria-label="Search" title="Search (Ctrl+F)" aria-keyshortcuts="Control+F" onClick={() => setSearching(true)}><SearchIcon size={19} aria-hidden /></button>
        <button type="button" className="ws-icon" aria-label={`Findings and reports, ${findingCount}`} title="Findings and reports" onClick={() => open("findings")}><FileSearch size={19} aria-hidden />{findingCount > 0 && <span className="ws-badge">{findingCount}</span>}</button>
        <button type="button" className="ws-icon" aria-label="Files" title="Files" onClick={() => open("files")}><Folder size={19} aria-hidden /></button>
        <span className="ws-spacer" />
        <Link className="ws-icon" href={`/engagements/${engagementId}`} aria-label="This engagement" title="This engagement"><Crosshair size={19} aria-hidden /></Link>
        <Link className="ws-icon" href="/dashboard" aria-label="Dashboard" title="Dashboard"><LayoutDashboard size={19} aria-hidden /></Link>
        <Link className="ws-icon" href="/usage" aria-label="Usage" title="Usage"><Gauge size={19} aria-hidden /></Link>
        <Link className="ws-icon" href="/settings" aria-label="Settings" title="Settings"><Settings size={19} aria-hidden /></Link>
      </nav>

      {searching && <Search entries={searchable()} onChoose={choose} onClose={() => setSearching(false)} />}

      <div className="ws-surface" data-panel={tabs.length > 0} data-focused={focused}>
        {drawer && (
          <aside className="ws-drawer" aria-label="Conversations">
            <label className="ws-eyebrow" htmlFor="ws-engagement">Engagement</label>
            <select id="ws-engagement" value={engagementId} onChange={(event) => router.push(`/workspace/${event.target.value}`)}>
              {engagements.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}{entry.name === status?.activeEngagement ? " (active)" : ""}</option>)}
            </select>
            <Link className="ws-pill" href="/engagements/new"><Plus size={14} aria-hidden /> New engagement</Link>
            <span className="ws-eyebrow">Conversations</span>
            <div className="ws-conversations">
              {status?.conversations.length === 0 && <p className="ws-empty">No conversations yet</p>}
              {status?.conversations.map((entry) => (
                <button key={entry.id} type="button" aria-current={entry.id === conversationId || undefined} onClick={() => { go(entry.id); setDrawer(false); }}>
                  <span>{entry.title}</span>
                  <small>{[entry.mode && entry.mode.charAt(0).toUpperCase() + entry.mode.slice(1), entry.status === "busy" ? "running" : entry.status === "interrupted" ? "waiting for you" : "", new Date(entry.updatedAt).toLocaleDateString([], { month: "short", day: "numeric" })].filter(Boolean).join(" · ")}</small>
                </button>
              ))}
            </div>
          </aside>
        )}

        <main className="ws-chat">
          <header className="ws-header">
            <div className="ws-title"><strong>{engagement?.name ?? "Workspace"}</strong>{conversation && <span title={conversation.title}>{conversation.title}</span>}</div>
            <div className="ws-modes" role="group" aria-label="Mode">
              {MODES.map((entry) => (
                <button key={entry} type="button" aria-pressed={entry === mode} title={modeHint(entry)} disabled={entry === "blue" && !status?.blueAvailable} onClick={() => switchMode(entry)}>
                  {entry.charAt(0).toUpperCase() + entry.slice(1)}
                </button>
              ))}
            </div>
          </header>
          <ChatLane key={conversationId ?? "new"} items={shown} objectives={objectives} onOpenSpecialist={(id) => open("specialist", id)} empty={
            !status || (conversationId && !view) ? <p className="ws-empty">{error ? "This conversation could not be opened." : "Loading"}</p> : (
              <div className="ws-welcome">
                <AgentAvatar agent="mirage" size={72} />
                <h1>{mode === "plan" ? "What do you want to test?" : mode === "blue" ? "What should Blue look at?" : "What should the agent do?"}</h1>
                <p>{status.blocked ?? (mode === "red" && !status.scopeReady ? "Red needs an enforced scope first. Switch to Plan to define it." : mode === "blue" ? "Blue defends. It turns what Red found into detection and fixes, and can watch the traffic of a service on this computer. It only reads and never changes a system." : "The run starts when you send your first instruction.")}</p>
                {mode === "blue" && !status.blocked && <div className="ws-actions">
                  {artifacts.findings.length > 0 && <button type="button" className="ws-pill" onClick={() => setDraft((current) => ({ text: BLUE_REQUEST, count: current.count + 1 }))}>Start from the findings</button>}
                  <button type="button" className="ws-pill" onClick={() => open("sensor")}>Watch live traffic</button>
                </div>}
                {status.blocked && desktop && <button type="button" className="ws-pill" onClick={() => void desktop.chooseEngagement()}>Switch engagement</button>}
              </div>
            )
          } />
          <div className="ws-approvals"><ApprovalGate engagementId={engagementId} /></div>
          <Composer key={`composer-${engagementId}-${draft.count}`} draft={draft.text} view={view} mode={mode} busy={busy} error={error}
            activity={currentActivity(items, objectives)}
            blocked={status?.blocked ?? (mode === "red" && status && !status.scopeReady ? "Red needs an enforced scope" : null)}
            onDismissError={clearError} onRun={runAction} onStop={() => void stop()} />
        </main>

        {tab ? (
          <section className="ws-bench" aria-label="Details">
            <div className="ws-tabs">
              <button type="button" className="ws-icon" aria-label="Back to overview" title="Back to overview" onClick={closeAll}><ArrowLeft size={17} aria-hidden /></button>
              <div className="ws-tablist" role="tablist">
                {tabs.map((entry) => {
                  const Icon = TAB_ICON[entry.kind];
                  const selected = keyOf(entry) === active;
                  return (
                    <span key={keyOf(entry)} className="ws-tab" data-selected={selected}>
                      <button type="button" role="tab" aria-selected={selected} onClick={() => setActive(keyOf(entry))}><Icon size={15} aria-hidden /><span>{label(entry)}</span></button>
                      <button type="button" className="ws-tab-close" aria-label={`Close ${label(entry)}`} onClick={() => close(entry)}><X size={14} aria-hidden /></button>
                    </span>
                  );
                })}
              </div>
              <div className="ws-add">
                <button type="button" className="ws-icon" aria-label="Open a panel" title="Open a panel" aria-expanded={adding} onClick={() => setAdding(!adding)}><Plus size={18} aria-hidden /></button>
                {adding && <div className="ws-menu">{OPENABLE.map((kind) => { const Icon = TAB_ICON[kind]; return <button key={kind} type="button" onClick={() => open(kind)}><Icon size={15} aria-hidden /> {TAB_NAME[kind]}</button>; })}</div>}
              </div>
              <button type="button" className="ws-icon" aria-label={focused ? "Show the conversation" : "Fill the window"} title={focused ? "Show the conversation" : "Fill the window"} onClick={() => setFocused(!focused)}>{focused ? <Shrink size={17} aria-hidden /> : <Expand size={17} aria-hidden />}</button>
              <button type="button" className="ws-icon" aria-label="Close panels" title="Close panels" onClick={closeAll}><PanelRight size={17} aria-hidden /></button>
            </div>
            <div key={active} className="ws-bench-body" data-kind={tab.kind} role="tabpanel">{panel(tab)}</div>
          </section>
        ) : (
          <aside className="ws-rail" aria-label="Run overview">
            {mode === "blue" ? <><h2 className="ws-eyebrow">Sensor</h2><SensorCard onOpen={() => open("sensor")} /></> : <>
              <div className="ws-preview ws-preview-terminal">
                <div className="ws-preview-bar"><SquareTerminal size={13} aria-hidden /> Terminal<button type="button" className="ws-icon" aria-label="Open terminal" onClick={() => open("terminal")}><Expand size={15} aria-hidden /></button></div>
                <Terminal entries={commands} limit={3} />
              </div>
              <h2 className="ws-eyebrow">OPPLAN</h2>
              <div className="ws-preview ws-preview-plan">
                <button type="button" className="ws-icon" aria-label="Open the plan" onClick={() => open("plan")}><Expand size={15} aria-hidden /></button>
                <PlanGraph objectives={objectives} compact />
              </div>
              <h2 className="ws-eyebrow">Specialists <span>{specialists.length}</span></h2>
              {specialists.length === 0 ? <p className="ws-empty">None dispatched yet</p> : (
                <button type="button" className="ws-card ws-line" onClick={() => open("specialists")}>
                  <span className="ws-faces">{recent.map((item) => <AgentAvatar key={item.id} agent={item.agent} size={26} active={item.status === "running"} />)}</span>
                  <span className="ws-line-text">{running > 0 && `${running} running · `}{specialists.length - running} finished</span>
                </button>
              )}
            </>}
            <h2 className="ws-eyebrow">Findings <span>{findingCount}</span></h2>
            {findingCount === 0 && <p className="ws-empty">Nothing written yet</p>}
            {reports.map((file) => <FileCard key={file.path} file={file} onOpen={(path) => open("file", path)} />)}
            {artifacts.findings.map((finding) => <FindingCard key={finding.id} finding={finding} onOpen={(id) => open("finding", id)} />)}
          </aside>
        )}
      </div>
    </div>
  );
}

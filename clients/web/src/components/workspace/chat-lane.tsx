"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ChevronDown, ChevronRight, CircleAlert, FilePen, FileText, FolderOpen, ListChecks, Search, SquareTerminal, Waypoints, Wrench, type LucideIcon } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { agentName, buildRows, describeTool, duration, summarizeTools } from "@/lib/workspace-run/timeline";
import type { Item, Objective, SpecialistItem, StepStatus, ToolStep } from "@/lib/workspace-run/types";
import { AgentAvatar } from "./agent-avatar";

const ICONS: Record<string, LucideIcon> = {
  bash: SquareTerminal, read_file: FileText, write_file: FilePen, edit_file: FilePen, ls: FolderOpen,
  load_opplan: ListChecks, commit_opplan: ListChecks, update_objective: ListChecks, get_objective: ListChecks,
  mitre_lookup_technique: Search, mitre_lookup_tactic: Search,
};
const STATUS_TEXT: Record<StepStatus, string> = { running: "running", done: "done", failed: "failed", stopped: "stopped" };

export function Prose({ children }: { children: string }) {
  return (
    <div className="ws-prose">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: ({ children: label, href }) => <a href={href} target="_blank" rel="noreferrer noopener">{label}</a> }}>
        {children}
      </ReactMarkdown>
    </div>
  );
}

/** For a page that gets steps without their output, and loads it when a step is opened. */
export type LoadStep = (id: string) => Promise<{ input: string; output?: string }>;

export function ToolRow({ step, objectives, load }: { step: ToolStep; objectives?: Objective[]; load?: LoadStep }) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState<Awaited<ReturnType<LoadStep>> | "failed" | null>(null);
  const input = typeof step.args.command === "string" ? step.args.command : JSON.stringify(step.args, null, 2);
  const body = load ? loaded : { input, output: step.result };
  function toggle() {
    setOpen(!open);
    if (open || !load) return;
    setLoaded(null);
    load(step.id).then(setLoaded, () => setLoaded("failed"));
  }
  const { verb, detail } = describeTool(step, objectives);
  const Icon = step.status === "failed" ? CircleAlert : ICONS[step.tool] ?? Wrench;
  return (
    <div className="ws-tool" data-status={step.status}>
      <button type="button" className="ws-tool-row" aria-expanded={open} onClick={toggle}>
        <Icon size={15} aria-hidden />
        <strong>{verb}</strong>
        {detail && <code>{detail}</code>}
        {step.status !== "done" && <span className="ws-tool-status">{STATUS_TEXT[step.status]}</span>}
        <ChevronRight size={14} aria-hidden className="ws-turn" />
      </button>
      {open && (
        <div className="ws-tool-body">
          {body === null || body === "failed" ? <p className="ws-empty" role="status">{body ? "This step could not be loaded." : "Loading"}</p> : <>
            <pre>{body.input}</pre>
            {body.output !== undefined && <pre>{body.output || "(no output)"}</pre>}
          </>}
        </div>
      )}
    </div>
  );
}

function ToolGroup({ steps, objectives, load }: { steps: ToolStep[]; objectives: Objective[]; load?: LoadStep }) {
  const [open, setOpen] = useState(false);
  if (steps.length === 1) return <ToolRow step={steps[0]} objectives={objectives} load={load} />;
  const failed = steps.filter((step) => step.status === "failed").length;
  return (
    <div>
      <button type="button" className="ws-group" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="ws-dot" data-status={steps.some((step) => step.status === "running") ? "running" : failed ? "failed" : "done"} />
        <span>{summarizeTools(steps)}{failed > 0 && ` · ${failed} failed`}</span>
        <ChevronRight size={14} aria-hidden className="ws-turn" />
      </button>
      {open && <div className="ws-nested">{steps.map((step) => <ToolRow key={step.id} step={step} objectives={objectives} load={load} />)}</div>}
    </div>
  );
}

function lastWords(item: SpecialistItem): string {
  if (item.note) return item.note;
  const step = item.steps.at(-1);
  if (!step) return item.status === "running" ? "Starting" : "No activity recorded";
  if (step.kind === "text") return step.text.split("\n").find((line) => line.trim()) ?? "";
  const { verb, detail } = describeTool(step);
  return `${verb} ${detail}`.trim();
}

export function SpecialistCard({ item, onOpen }: { item: SpecialistItem; onOpen: (id: string) => void }) {
  const time = duration(item.at, item.endedAt);
  return (
    <button type="button" className="ws-card ws-specialist" onClick={() => onOpen(item.id)}>
      <AgentAvatar agent={item.agent} active={item.status === "running"} />
      <span className="ws-specialist-text">
        <span className="ws-specialist-title">{item.title || agentName(item.agent)}</span>
        <span className="ws-specialist-note">{lastWords(item)}</span>
      </span>
      <span className="ws-specialist-meta" data-status={item.status}>
        {[agentName(item.agent), STATUS_TEXT[item.status], time].filter(Boolean).join(" · ")}
      </span>
      <ChevronRight size={16} aria-hidden />
    </button>
  );
}

function SpecialistGroup({ items, onOpen }: { items: SpecialistItem[]; onOpen: (id: string) => void }) {
  const [open, setOpen] = useState(true);
  const running = items.filter((item) => item.status === "running").length;
  return (
    <div>
      <button type="button" className="ws-group ws-group-strong" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Waypoints size={18} aria-hidden />
        <span>{running ? "Running" : "Ran"} {running > 0 && running < items.length && `${running} of `}{items.length} specialist{items.length === 1 ? "" : "s"}</span>
        <ChevronDown size={15} aria-hidden className={open ? undefined : "ws-closed"} />
      </button>
      {open && <div className="ws-branch">{items.map((item) => <SpecialistCard key={item.id} item={item} onOpen={onOpen} />)}</div>}
    </div>
  );
}

const clock = (at: number) => new Date(at).toLocaleString([], {
  hour: "numeric", minute: "2-digit",
  ...(new Date(at).toDateString() !== new Date().toDateString() && { month: "short", day: "numeric" }),
});

export function ChatLane({ items, objectives, onOpenSpecialist, empty, load, older }: {
  items: Item[]; objectives: Objective[]; onOpenSpecialist: (id: string) => void; empty: React.ReactNode; load?: LoadStep;
  /** Set when the conversation has messages that are not in `items`. */
  older?: { busy: boolean; load: () => void };
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const [away, setAway] = useState(false);
  const rows = useMemo(() => buildRows(items), [items]);

  const toEnd = () => { const view = scroller.current; if (view) view.scrollTop = view.scrollHeight; };
  useEffect(() => { if (pinned.current) toEnd(); }, [rows]);
  // Older messages come in above the ones being read, which stay where they are.
  const before = useRef({ first: items[0]?.id, height: 0 });
  useLayoutEffect(() => {
    const view = scroller.current;
    if (!view) return;
    const first = items[0]?.id;
    if (!pinned.current && first !== before.current.first) view.scrollTop += view.scrollHeight - before.current.height;
    before.current = { first, height: view.scrollHeight };
  }, [items]);
  useEffect(() => {
    const view = scroller.current;
    if (!view) return;
    const observer = new ResizeObserver(() => { if (pinned.current) toEnd(); });
    observer.observe(view);
    return () => observer.disconnect();
  }, []);

  function onScroll() {
    const view = scroller.current;
    if (!view) return;
    pinned.current = view.scrollHeight - view.scrollTop - view.clientHeight < 80;
    setAway(!pinned.current);
  }

  return (
    <div className="ws-lane">
      <div ref={scroller} className="ws-scroll" onScroll={onScroll} role="log" aria-label="Conversation" tabIndex={0}>
        <div className="ws-column">
          {rows.length === 0 && empty}
          {older && <button type="button" className="ws-pill ws-older" disabled={older.busy} onClick={() => { pinned.current = false; older.load(); }}>Show older messages</button>}
          {rows.map((row) => {
            switch (row.kind) {
              case "time": return <time key={row.id} className="ws-time" dateTime={new Date(row.at).toISOString()}>{clock(row.at)}</time>;
              case "user": return <div key={row.id} data-message={row.id} className="ws-user">{row.text}</div>;
              case "agent": return <div key={row.id} data-message={row.id} className={row.streaming ? "ws-streaming" : undefined}><Prose>{row.text}</Prose></div>;
              case "tools": return <ToolGroup key={row.id} steps={row.steps} objectives={objectives} load={load} />;
              case "specialists": return <SpecialistGroup key={row.id} items={row.items} onOpen={onOpenSpecialist} />;
            }
          })}
        </div>
      </div>
      {away && (
        <button type="button" className="ws-latest" onClick={() => { pinned.current = true; setAway(false); toEnd(); }}>
          <ArrowDown size={14} aria-hidden /> Latest
        </button>
      )}
    </div>
  );
}

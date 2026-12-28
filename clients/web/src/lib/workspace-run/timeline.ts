import type { Item, Objective, SpecialistItem, StepStatus, ToolStep } from "./types";

export type Row =
  | { kind: "time"; id: string; at: number }
  | { kind: "user" | "agent"; id: string; text: string; streaming?: boolean }
  | { kind: "tools"; id: string; steps: ToolStep[] }
  | { kind: "specialists"; id: string; items: SpecialistItem[] };

const TIME_GAP_MS = 120_000;

/** Group consecutive work so the conversation stays readable. */
export function buildRows(items: Item[]): Row[] {
  const rows: Row[] = [];
  let lastTime = 0;
  for (const item of items) {
    if (item.at !== undefined && item.at - lastTime >= TIME_GAP_MS) {
      rows.push({ kind: "time", id: `time-${item.id}`, at: item.at });
      lastTime = item.at;
    }
    const last = rows.at(-1);
    if (item.kind === "tool") {
      if (last?.kind === "tools") last.steps.push(item);
      else rows.push({ kind: "tools", id: `tools-${item.id}`, steps: [item] });
    } else if (item.kind === "specialist") {
      if (last?.kind === "specialists") last.items.push(item);
      else rows.push({ kind: "specialists", id: `specialists-${item.id}`, items: [item] });
    } else {
      rows.push({ kind: item.kind, id: item.id, text: item.text, ...(item.kind === "agent" && item.streaming && { streaming: true }) });
    }
  }
  return rows;
}

interface ToolLabel { verb: string; past: string; one: string; many: string }

const LABELS: Record<string, ToolLabel> = {
  bash: { verb: "Run", past: "Ran", one: "command", many: "commands" },
  read_file: { verb: "Read", past: "Read", one: "file", many: "files" },
  write_file: { verb: "Write", past: "Wrote", one: "file", many: "files" },
  edit_file: { verb: "Edit", past: "Edited", one: "file", many: "files" },
  ls: { verb: "List", past: "Listed", one: "folder", many: "folders" },
  load_opplan: { verb: "Read plan", past: "Read", one: "plan", many: "plans" },
  commit_opplan: { verb: "Update plan", past: "Made", one: "plan update", many: "plan updates" },
  update_objective: { verb: "Update objective", past: "Updated", one: "objective", many: "objectives" },
  get_objective: { verb: "Read objective", past: "Read", one: "objective", many: "objectives" },
  mitre_lookup_technique: { verb: "Look up technique", past: "Looked up", one: "technique", many: "techniques" },
  mitre_lookup_tactic: { verb: "Look up tactic", past: "Looked up", one: "tactic", many: "tactics" },
};

function humanize(name: string): string {
  const text = name.replaceAll("_", " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function agentName(id: string): string {
  return id === "decepticon" ? "Mirage" : humanize(id) || "Specialist";
}

export function describeTool(step: ToolStep, objectives: Objective[] = []): { verb: string; detail: string } {
  const { args } = step;
  const text = (key: string) => (typeof args[key] === "string" ? args[key] : "");
  const objective = objectives.find((entry) => entry.id && (entry.id === args.objective_id || entry.id === args.id));
  const detail = objective?.title || text("command") || text("file_path") || text("path") || text("query") || text("technique_id") || text("url") || text("name");
  return { verb: LABELS[step.tool]?.verb ?? humanize(step.tool), detail: detail.split("\n")[0].replace(/^\/workspace\//, "") };
}

/** "Read 3 files · Ran 2 commands", in order of first appearance. */
export function summarizeTools(steps: ToolStep[]): string {
  const counts = new Map<string, number>();
  for (const step of steps) counts.set(step.tool, (counts.get(step.tool) ?? 0) + 1);
  return [...counts].map(([tool, count]) => {
    const label = LABELS[tool];
    if (!label) return count === 1 ? humanize(tool) : `${humanize(tool)} ×${count}`;
    return `${label.past} ${count} ${count === 1 ? label.one : label.many}`;
  }).join(" · ");
}

export interface TerminalEntry { id: string; agent: string; command: string; output: string; status: StepStatus }

/** Real commands and their output, across the coordinator and specialists. */
export function terminalEntries(items: Item[]): TerminalEntry[] {
  const entries: TerminalEntry[] = [];
  const add = (step: ToolStep, agent: string) => {
    if (step.tool !== "bash" || typeof step.args.command !== "string") return;
    entries.push({ id: step.id, agent, command: step.args.command, output: step.result ?? "", status: step.status });
  };
  for (const item of items) {
    if (item.kind === "tool") add(item, "decepticon");
    else if (item.kind === "specialist") for (const step of item.steps) if (step.kind === "tool") add(step, item.agent);
  }
  return entries;
}

/** What the agent is doing now, from the last unfinished step. */
export function currentActivity(items: Item[], objectives: Objective[] = []): string {
  for (const item of [...items].reverse()) {
    if (item.kind === "specialist" && item.status === "running") {
      const step = item.steps.findLast((entry): entry is ToolStep => entry.kind === "tool" && entry.status === "running");
      const action = step ? describeTool(step) : null;
      return action ? `${agentName(item.agent)}: ${`${action.verb} ${action.detail}`.trim()}` : `${agentName(item.agent)} is working`;
    }
    if (item.kind === "tool" && item.status === "running") {
      const { verb, detail } = describeTool(item, objectives);
      return `${verb} ${detail}`.trim();
    }
  }
  return "Thinking";
}

/** Longest dependency chain before each objective; cycles and gaps count as 0. */
export function planLayers(objectives: Objective[]): Objective[][] {
  const byId = new Map(objectives.map((objective) => [objective.id, objective]));
  const depths = new Map<string, number>();
  const depth = (objective: Objective, trail: Set<string>): number => {
    const known = depths.get(objective.id);
    if (known !== undefined) return known;
    if (trail.has(objective.id)) return 0;
    const next = new Set(trail).add(objective.id);
    const parents = objective.blocked_by.flatMap((id) => byId.get(id) ?? []);
    const value = parents.length ? 1 + Math.max(...parents.map((parent) => depth(parent, next))) : 0;
    depths.set(objective.id, value);
    return value;
  };
  const layers: Objective[][] = [];
  for (const objective of objectives) (layers[depth(objective, new Set())] ??= []).push(objective);
  return Array.from(layers, (layer) => layer ?? []).filter((layer) => layer.length > 0);
}

export function duration(from?: number, to?: number): string {
  if (from === undefined || to === undefined || to < from) return "";
  const seconds = Math.round((to - from) / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m ${seconds % 60}s` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

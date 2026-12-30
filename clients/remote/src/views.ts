import type { Item, SpecialistItem, ToolStep } from "../../web/src/lib/workspace-run/types.ts";
import { Refusal } from "./refusal.ts";

/**
 * What a phone gets to see. Every answer is built field by field, so a field
 * that the workspace adds later stays on the computer until it is listed here.
 */

type Dict = Record<string, unknown>;
const isDict = (value: unknown): value is Dict => typeof value === "object" && value !== null && !Array.isArray(value);
const dict = (value: unknown): Dict => (isDict(value) ? value : {});
const dicts = (value: unknown): Dict[] => (Array.isArray(value) ? value.filter(isDict) : []);
const isPlain = (value: unknown) => value === null || ["string", "number", "boolean"].includes(typeof value);

/** Copy the named plain values, and the named lists of text. */
function pick(source: Dict, keys: string[], lists: string[] = []): Dict {
  const view: Dict = {};
  for (const key of keys) if (key in source && isPlain(source[key])) view[key] = source[key];
  for (const key of lists) if (Array.isArray(source[key])) view[key] = source[key].filter((entry) => typeof entry === "string");
  return view;
}

export const engagements = (rows: unknown) => ({
  engagements: dicts(rows).map((row) => ({ ...pick(row, ["id", "name", "status"]), target: row.targetValue, ...pick(row, ["updatedAt"]) })),
});

export const engagementStatus = (raw: unknown) => ({
  ...pick(dict(raw), ["scopeReady", "blocked", "activeEngagement", "asks"]),
  conversations: dicts(dict(raw).conversations).map((entry) => pick(entry, ["id", "title", "mode", "status", "updatedAt"])),
});

/** Of the files behind a result, only the findings: a phone cannot open files. */
const findingFiles = (paths: unknown) => (Array.isArray(paths) ? paths : []).flatMap((path) => (typeof path === "string" && /\/findings\/[\w-]+\.md$/.exec(path)) || []);

const objectives = (raw: unknown) => dicts(raw).map((entry) => ({
  ...pick(entry,
    ["id", "title", "status", "phase", "priority", "description", "outcome", "notes", "owner", "opsec", "opsec_notes", "c2_tier"],
    ["acceptance_criteria", "blocked_by", "mitre"]),
  evidence: findingFiles(entry.evidence),
}));

export const plan = (raw: unknown) => ({ objectives: objectives(dict(raw).objectives) });

export const findings = (raw: unknown) => ({
  findings: dicts(raw).map((entry) => pick(entry,
    ["id", "title", "severity", "description", "evidence", "attackVector", "cvssScore", "cvssVector", "remediation", "resultKind", "verificationStatus", "verificationRationale", "reportStatus", "discoveredAt"],
    ["affectedAssets", "cwe", "mitre"])),
});

const TOKENS = ["answers", "written", "read"];
export function usage(raw: unknown) {
  const { limits, gateway, engagements: perEngagement } = dict(raw);
  return {
    limits: isDict(limits) ? { ...pick(limits, ["at"]), windows: dicts(limits.windows).map((entry) => pick(entry, ["key", "name", "used", "resetsAt"])) } : null,
    gateway: isDict(gateway) ? {
      days: dicts(gateway.days).map((entry) => pick(entry, ["day", ...TOKENS])),
      models: dicts(gateway.models).map((entry) => pick(entry, ["model", ...TOKENS])),
    } : null,
    engagements: dicts(perEngagement).map((entry) => pick(entry, ["id", "name", ...TOKENS])),
  };
}

// ── Conversation ────────────────────────────────────────────────

const PAGE = 30;
const LINE = 200;
/** The arguments that name what a tool works on; the workspace shows the same. */
const LINE_ARGS = ["command", "file_path", "path", "query", "technique_id", "url", "name", "objective_id", "id"];

/** A tool step as one line, without its output. */
function toolLine(step: ToolStep): Dict {
  const args = Object.fromEntries(LINE_ARGS.flatMap((key) => {
    const value = step.args[key];
    return typeof value === "string" ? [[key, value.split("\n")[0]!.slice(0, LINE)]] : [];
  }));
  return { ...pick(step as unknown as Dict, ["kind", "id", "at", "tool", "status"]), args, hasOutput: Boolean(step.result) };
}

function specialistLine(item: SpecialistItem): Dict {
  const step = item.steps.findLast((entry) => entry.kind === "tool" && entry.status === "running") ?? item.steps.at(-1);
  const activity = step?.kind === "text" ? { ...pick(step as unknown as Dict, ["kind", "id", "at"]), text: (step.text.split("\n").find((line) => line.trim()) ?? "").slice(0, LINE) } : step && toolLine(step);
  return {
    ...pick(item as unknown as Dict, ["kind", "id", "at", "agent", "title", "status", "endedAt", "note"]),
    steps: item.steps.length, activity: activity ?? null,
  };
}

function itemLine(item: Item): Dict {
  if (item.kind === "tool") return toolLine(item);
  if (item.kind === "specialist") return specialistLine(item);
  return pick(item as unknown as Dict, ["kind", "id", "at", "text", "streaming"]);
}

const itemsOf = (raw: unknown): Item[] => dicts(dict(raw).items) as unknown as Item[];

export interface Question { id: string; multiSelect: boolean; allowOther: boolean; options: Array<{ label: string; description: string }> }

export function question(raw: unknown): Question | null {
  const value = dict(raw).question;
  if (!isDict(value) || typeof value.id !== "string" || !value.id) return null;
  return {
    ...pick(value, ["header", "question"]), id: value.id, multiSelect: value.multiSelect === true, allowOther: value.allowOther === true,
    options: dicts(value.options).map((option) => ({ label: String(option.label ?? ""), description: String(option.description ?? "") })),
  };
}

const status = (raw: unknown) => ({ ...pick(dict(raw), ["canResume", "failure", "running", "runId"]), question: question(raw) });

/** The latest messages, or the ones before a message that is on screen. */
export function conversation(raw: unknown, before: string | null = null) {
  if (!Array.isArray(dict(raw).items)) throw new Error("no conversation");
  const items = itemsOf(raw);
  const end = before === null ? items.length : items.findIndex((item) => item.id === before);
  if (end < 0) throw new Refusal(404, "This part of the conversation is no longer there.");
  const start = Math.max(0, end - PAGE);
  const page = { items: items.slice(start, end).map(itemLine), more: start > 0 };
  return before === null ? { ...page, ...status(raw), objectives: objectives(dict(raw).objectives) } : page;
}

/** The arguments and output of one step, or the steps of one specialist. */
export function step(raw: unknown, id: string) {
  for (const item of itemsOf(raw)) {
    if (item.id === id && item.kind === "specialist") {
      return { brief: item.brief, steps: item.steps.map((entry) => (entry.kind === "tool" ? toolLine(entry) : pick(entry as unknown as Dict, ["kind", "id", "at", "text"]))) };
    }
    const found = item.kind === "specialist" ? item.steps.find((entry) => entry.id === id) : item.id === id ? item : undefined;
    if (found?.kind === "tool") return { ...pick(found as unknown as Dict, ["tool", "status", "result"]), args: argumentList(found.args) };
  }
  throw new Refusal(404, "This step is no longer there.");
}

/** Turns the events of the workspace into events for one phone. */
export function liveView(): (event: string, raw: unknown) => { event: string; data: Dict } | null {
  const sent = new Map<string, string>();
  let first = "";
  return (event, raw) => {
    if (event === "idle") return { event, data: conversation(raw) };
    if (event !== "update") return null;
    const { order: allIds, objectives: plan } = dict(raw);
    const ids = Array.isArray(allIds) ? allIds.filter((id): id is string => typeof id === "string") : [];
    let start = first ? ids.indexOf(first) : -1;
    const fresh = start < 0;
    if (fresh) {
      start = Math.max(0, ids.length - PAGE);
      first = ids[start] ?? "";
    }
    const order = ids.slice(start);
    const shown = new Set(order);
    const items = itemsOf(raw).filter((item) => !fresh || shown.has(item.id)).map(itemLine).filter((line) => {
      const encoded = JSON.stringify(line);
      if (sent.get(String(line.id)) === encoded) return false;
      sent.set(String(line.id), encoded);
      return true;
    });
    if (!items.length && plan === undefined) return null;
    return { event, data: { items, order, more: start > 0, ...(plan !== undefined && { objectives: objectives(plan) }) } };
  };
}

/** How the last run ended; null while one is busy. No kind means that somebody stopped it, which is no news. */
export function runEnd(raw: unknown): { id: string; at: number | null; kind: "question" | "failed" | "finished" | null } | null {
  const { running, failure, canResume, lastRun } = dict(raw);
  if (typeof running !== "boolean") throw new Error("no conversation");
  if (running) return null;
  const { id, status: ended, endedAt } = dict(lastRun);
  const open = question(raw);
  const at = typeof endedAt === "string" ? Date.parse(endedAt) : NaN;
  const kind = open ? "question" : failure || ended === "error" || ended === "timeout" ? "failed" : ended === "success" && !canResume ? "finished" : null;
  return { id: open?.id ?? String(id ?? ""), at: Number.isFinite(at) ? at : null, kind };
}

// ── Approvals ───────────────────────────────────────────────────

const ARGUMENT = 8_000;
/** An answer needs a moment to reach the agent before it gives up waiting. */
const MARGIN_MS = 2_000;
export const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function argumentList(args: unknown): Array<{ name: string; value: string }> {
  return Object.entries(dict(args)).map(([name, value]) => {
    const text = typeof value === "string" ? value : JSON.stringify(value) ?? "";
    return { name, value: text.length > ARGUMENT ? `${text.slice(0, ARGUMENT)}\n… ${text.length - ARGUMENT} more characters not shown` : text };
  });
}

const uuidOrNull = (value: unknown) => (typeof value === "string" && UUID.test(value) ? value : null);

/** The runs that may do everything without asking. One is added at a time, so the last ones are enough. */
export function allowedRuns(raw: unknown): string[] {
  const { runs } = dict(raw);
  return (Array.isArray(runs) ? runs : []).flatMap((run) => uuidOrNull(run) ?? []).slice(-50);
}

/** Requests that can still be answered. The file also keeps the ones that timed out. */
export function approvals(raw: unknown, now: number) {
  return dicts(raw).flatMap((entry) => {
    const { timeout_seconds: seconds } = dict(entry.matched_rule);
    if (typeof entry.request_id !== "string" || !UUID.test(entry.request_id) || typeof entry.created_at !== "number" || typeof seconds !== "number") return [];
    const expiresAt = (entry.created_at + seconds) * 1000 - MARGIN_MS;
    if (now >= expiresAt) return [];
    return [{
      id: entry.request_id, runId: uuidOrNull(entry.run_id), tool: String(entry.tool_name ?? ""), agent: String(entry.agent_name ?? ""), reason: String(entry.reason ?? ""),
      createdAt: entry.created_at * 1000, expiresAt, args: argumentList(entry.tool_args_redacted),
    }];
  });
}

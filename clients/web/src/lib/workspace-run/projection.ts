import { extractText, stripResultTags } from "@mirage/streaming";
import type { Item, LastRun, Objective, Question, SpecialistItem, StepStatus, TextStep, ToolStep } from "./types";

/**
 * Turns LangGraph thread state and its run stream into display items.
 *
 * Everything leaving this module is built field by field: raw graph state holds
 * credentials (`proxy_api_key`) and must never reach the browser.
 */

export const TEXT_LIMIT = 20_000;
const ARG_LIMIT = 4_000;

type Dict = Record<string, unknown>;

interface Message {
  id: string;
  type: string;
  name: string;
  text: string;
  toolCalls: Array<{ id: string; name: string; args: Dict }>;
  toolCallId: string;
  failed: boolean;
}

interface SpecialistEvent {
  key: string;
  type: string;
  session: string;
  agent: string;
  at?: number;
  id: string;
  prompt: string;
  text: string;
  tool: string;
  args: Dict;
  content: string;
  failed: boolean;
  cancelled: boolean;
}

export interface Projection {
  openedAt: number;
  messages: Message[];
  partial: Message | null;
  /** Live messages written by the coordinator itself. */
  own: Set<string>;
  events: Map<string, SpecialistEvent>;
  times: Map<string, number | undefined>;
  sawValues: boolean;
  objectives: Objective[];
}

const isDict = (value: unknown): value is Dict => typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown): string => (typeof value === "string" ? value : "");
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const strings = (value: unknown): string[] => list(value).filter((entry): entry is string => typeof entry === "string");

export function clip(text: string, limit = TEXT_LIMIT): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}\n… ${text.length - limit} more characters not shown`;
}

/**
 * Drop the quarantine envelope and status trailer that the backend adds for the
 * model. A failing exit code stays visible.
 */
export function unwrapOutput(text: string): string {
  return text
    .replace(/^<UNTRUSTED_TOOL_OUTPUT\b[^\n>]*>\n/i, "")
    .replace(/\n?<\/UNTRUSTED_TOOL_OUTPUT>\s*$/i, "")
    // DCPTN: conversations saved before the rename to Mirage.
    .replace(/\n?\[(?:MIRAGE|DCPTN)_STATUS incomplete\]\s*$/, "")
    .replace(/(?:(?:^|\n)\[cwd: [^\n]*\])?(^|\n)\[(?:MIRAGE|DCPTN)_COMPLETE exit=(\d+)\]\s*$/, (_match, start: string, code: string) => (code === "0" ? "" : `${start}[exit ${code}]`));
}

function clipArgs(args: unknown): Dict {
  if (!isDict(args)) return {};
  return Object.fromEntries(
    Object.entries(args).map(([key, value]) => {
      if (typeof value === "string") return [key, clip(value, ARG_LIMIT)];
      const encoded = JSON.stringify(value) ?? "";
      return [key, encoded.length > ARG_LIMIT ? clip(encoded, ARG_LIMIT) : value];
    }),
  );
}

/** The runtime also writes instructions to the agent as if they were the operator's. */
const isInternal = (raw: Dict): boolean => isDict(raw.additional_kwargs) && raw.additional_kwargs.mirage_internal === true;

function parseMessages(value: unknown): Message[] {
  return list(value).filter(isDict).filter((raw) => !isInternal(raw)).map((raw, index) => ({
    id: str(raw.id) || `message-${index}`,
    type: str(raw.type) === "AIMessageChunk" ? "ai" : str(raw.type),
    name: str(raw.name),
    text: extractText(raw.content),
    toolCalls: list(raw.tool_calls).filter(isDict).map((call, position) => ({
      id: str(call.id) || `${str(raw.id)}-${position}`,
      name: str(call.name),
      args: isDict(call.args) ? call.args : {},
    })),
    toolCallId: str(raw.tool_call_id),
    failed: raw.status === "error",
  }));
}

export function parseObjectives(value: unknown): Objective[] {
  return list(value).filter(isDict).map((raw) => ({
    id: str(raw.id),
    title: str(raw.title),
    status: str(raw.status) || "pending",
    phase: str(raw.phase),
    priority: typeof raw.priority === "number" ? raw.priority : null,
    description: str(raw.description),
    acceptance_criteria: strings(raw.acceptance_criteria),
    blocked_by: strings(raw.blocked_by),
    mitre: strings(raw.mitre),
    opsec: str(raw.opsec),
    opsec_notes: str(raw.opsec_notes),
    c2_tier: str(raw.c2_tier),
    outcome: str(raw.outcome),
    notes: str(raw.notes),
    owner: str(raw.owner),
    evidence: strings(raw.evidence_refs),
  }));
}

function addEvent(projection: Projection, raw: unknown): void {
  if (!isDict(raw)) return;
  const type = str(raw.type);
  const session = str(raw.session_id);
  if (!type.startsWith("subagent_") || !session) return;
  // The stream and the saved transcript both carry every event.
  const key = `${session}|${type}|${str(raw.id) || str(raw.created_at)}`;
  if (projection.events.has(key)) return;
  const at = Date.parse(str(raw.created_at));
  projection.events.set(key, {
    key, type, session,
    agent: str(raw.agent),
    at: Number.isFinite(at) ? at : undefined,
    id: str(raw.id),
    prompt: str(raw.prompt),
    text: str(raw.text),
    tool: str(raw.tool),
    args: isDict(raw.args) ? raw.args : {},
    content: str(raw.content),
    failed: raw.error === true || raw.status === "error",
    cancelled: raw.cancelled === true,
  });
}

function valuesOf(state: unknown): Dict {
  return isDict(state) && isDict(state.values) ? state.values : {};
}

export function createProjection(state: unknown, openedAt: number): Projection {
  const values = valuesOf(state);
  const projection: Projection = {
    openedAt,
    messages: parseMessages(values.messages),
    partial: null,
    own: new Set(),
    events: new Map(),
    times: new Map(),
    sawValues: false,
    objectives: parseObjectives(values.objectives),
  };
  for (const event of list(values.subagent_transcripts)) addEvent(projection, event);
  return projection;
}

/** Note when messages first appeared; the messages themselves carry no time. */
function recordTimes(projection: Projection, messages: Message[], at: number): void {
  const last = messages.at(-1);
  for (const message of messages) {
    if (projection.times.has(message.id)) continue;
    // The first snapshot repeats the conversation so far. Only the instruction
    // that started this run belongs to the moment the run began.
    const known = projection.sawValues || (message === last && message.type === "human");
    projection.times.set(message.id, known ? at : undefined);
  }
  projection.sawValues = true;
}

/**
 * Apply one stream event. Joining a run replays it from the start, so events
 * from before `openedAt` add detail but never replace the newer saved state.
 */
export function applyEvent(projection: Projection, event: { id?: string; event: string; data: unknown }): void {
  const [name, namespace] = event.event.split("|");
  if (name === "custom") {
    addEvent(projection, event.data);
    return;
  }
  if (namespace !== undefined) return;
  const at = Number(event.id?.split("-")[0]);
  const replayed = Number.isFinite(at) && at < projection.openedAt;

  if (name === "values" && isDict(event.data) && Array.isArray(event.data.messages)) {
    const messages = parseMessages(event.data.messages);
    if (Number.isFinite(at)) recordTimes(projection, messages, at);
    if (replayed) return;
    projection.messages = messages;
    if (Array.isArray(event.data.objectives)) projection.objectives = parseObjectives(event.data.objectives);
    for (const entry of list(event.data.subagent_transcripts)) addEvent(projection, entry);
    if (projection.partial && messages.some((message) => message.id === projection.partial?.id)) projection.partial = null;
  } else if (name === "messages/metadata" && isDict(event.data)) {
    for (const [id, entry] of Object.entries(event.data)) {
      const metadata = isDict(entry) && isDict(entry.metadata) ? entry.metadata : entry;
      // Specialists stream on the same channel; only their nested checkpoint
      // namespace tells their text apart from the coordinator's.
      const checkpoint = isDict(metadata) ? metadata.langgraph_checkpoint_ns : undefined;
      if (typeof checkpoint === "string" && !checkpoint.includes("|")) projection.own.add(id);
    }
  } else if ((name === "messages/partial" || name === "messages/complete") && !replayed) {
    const message = parseMessages(event.data).at(-1);
    if (message?.type === "ai" && projection.own.has(message.id) && !projection.messages.some((known) => known.id === message.id)) projection.partial = message;
  }
}

function toolStep(id: string, tool: string, args: Dict, active: boolean, at?: number): ToolStep {
  return { kind: "tool", id, tool, args: clipArgs(args), status: active ? "running" : "stopped", ...(at !== undefined && { at }) };
}

function settle(step: ToolStep, result: string, failed: boolean): void {
  step.result = clip(unwrapOutput(result));
  step.status = failed ? "failed" : "done";
}

function buildSessions(projection: Projection, active: boolean): SpecialistItem[] {
  const sessions = new Map<string, { item: SpecialistItem; prompt: string; tools: Map<string, ToolStep> }>();
  const events = [...projection.events.values()].sort((left, right) => (left.at ?? 0) - (right.at ?? 0));
  for (const event of events) {
    let session = sessions.get(event.session);
    if (!session) {
      session = {
        prompt: event.prompt,
        tools: new Map(),
        item: {
          kind: "specialist", id: event.session, agent: event.agent, title: firstLine(event.prompt),
          brief: event.prompt, status: active ? "running" : "stopped", steps: [],
          ...(event.at !== undefined && { at: event.at }),
        },
      };
      sessions.set(event.session, session);
    }
    const { item, tools } = session;
    if (event.type === "subagent_message" && event.text) {
      item.steps.push({ kind: "text", id: event.key, text: clip(stripResultTags(event.text)), ...(event.at !== undefined && { at: event.at }) } satisfies TextStep);
    } else if (event.type === "subagent_tool_call") {
      const step = toolStep(event.key, event.tool, event.args, active, event.at);
      tools.set(event.id || event.key, step);
      item.steps.push(step);
    } else if (event.type === "subagent_tool_result") {
      let step = tools.get(event.id);
      if (!step) {
        step = toolStep(event.key, event.tool, event.args, false, event.at);
        item.steps.push(step);
      }
      settle(step, event.content, event.failed);
    } else if (event.type === "subagent_end") {
      item.status = event.failed ? "failed" : event.cancelled ? "stopped" : "done";
      if (event.at !== undefined) item.endedAt = event.at;
    }
  }
  for (const { item } of sessions.values()) {
    if (item.status === "running") continue;
    for (const step of item.steps) if (step.kind === "tool" && step.status === "running") step.status = "stopped";
  }
  return [...sessions.values()].map(({ item }) => item);
}

function firstLine(text: string): string {
  const line = text.split("\n").map((entry) => entry.trim()).find(Boolean) ?? "";
  return line.length > 120 ? `${line.slice(0, 117)}…` : line;
}

/** Middleware speaks to the model through reminder blocks the operator never wrote. */
function withoutReminders(text: string): string {
  return text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
}

export function projectItems(projection: Projection, active: boolean): Item[] {
  const items: Item[] = [];
  const sessions = buildSessions(projection, active);
  const unpaired = new Set(sessions);
  const titles = new Map(projection.objectives.map((objective) => [objective.id, objective.title]));
  const calls = new Map<string, ToolStep | SpecialistItem>();
  const questions = new Set<string>();
  const messages = projection.partial ? [...projection.messages, projection.partial] : projection.messages;

  for (const message of messages) {
    const at = projection.times.get(message.id);
    const time = at !== undefined ? { at } : {};
    if (message.type === "human") {
      const text = withoutReminders(message.text);
      if (text) items.push({ kind: "user", id: message.id, text: clip(text), ...time });
    } else if (message.type === "ai") {
      const text = stripResultTags(message.text);
      const streaming = message === projection.partial && active;
      if (text) items.push({ kind: "agent", id: message.id, text: clip(text), ...time, ...(streaming && { streaming }) });
      // Arguments of a message still being written are incomplete.
      if (message === projection.partial) continue;
      for (const call of message.toolCalls) {
        if (call.name === "ask_user_question") {
          questions.add(call.id);
          const question = str(call.args.question);
          if (question) items.push({ kind: "agent", id: call.id, text: question, ...time });
        } else if (call.name === "task") {
          const agent = str(call.args.subagent_type);
          const brief = str(call.args.description);
          const session = [...unpaired].find((entry) => entry.agent === agent && brief.trim().startsWith(entry.brief.trim().slice(0, 100)));
          if (session) unpaired.delete(session);
          const item: SpecialistItem = session ?? {
            kind: "specialist", id: call.id, agent, title: "", brief: "", status: active ? "running" : "stopped", steps: [], ...time,
          };
          item.id = call.id;
          item.title = titles.get(str(call.args.task_id)) || firstLine(brief);
          item.brief = clip(brief);
          calls.set(call.id, item);
          items.push(item);
        } else {
          const step = toolStep(call.id, call.name, call.args, active, at);
          calls.set(call.id, step);
          items.push(step);
        }
      }
    } else if (message.type === "tool") {
      if (questions.has(message.toolCallId)) {
        items.push({ kind: "user", id: `${message.toolCallId}-answer`, text: clip(message.text), ...time });
        continue;
      }
      const call = calls.get(message.toolCallId);
      if (!call) continue;
      if (call.kind === "tool") {
        settle(call, message.text, message.failed);
      } else {
        if (message.failed) call.status = "failed";
        else if (call.status === "running" || call.status === "stopped") call.status = "done" satisfies StepStatus;
        const note = firstLine(stripResultTags(message.text));
        if (note) call.note = note;
      }
    }
  }
  // Work whose dispatch is no longer in the conversation, e.g. after compaction.
  return [...items, ...unpaired];
}

export function openQuestion(state: unknown): Question | null {
  if (!isDict(state)) return null;
  for (const task of list(state.tasks).filter(isDict)) {
    for (const interrupt of list(task.interrupts).filter(isDict)) {
      const value = interrupt.value;
      if (!isDict(value) || value.type !== "ask_user_question") continue;
      return {
        id: str(value.id),
        header: str(value.header),
        question: str(value.question),
        options: list(value.options).filter(isDict).map((option) => ({ label: str(option.label), description: str(option.description) })),
        multiSelect: value.multi_select === true,
        allowOther: value.allow_other === true,
      };
    }
  }
  return null;
}

/** Explain a failed run. The error itself can quote requests, so it stays on the server. */
export function runFailure(state: unknown): string | null {
  const error = isDict(state) ? list(state.tasks).filter(isDict).map((task) => str(task.error)).find(Boolean) : undefined;
  if (!error) return null;
  if (/timeout|timed out|in time/i.test(error)) return "The run stopped because the model did not finish its answer in time. You can resume it.";
  if (/unreachable|connect/i.test(error)) return "The run stopped because the model could not be reached. Check the connection and resume it.";
  if (/rate.?limit|\b429\b|overloaded|\b529\b/i.test(error)) return "The run stopped because the model provider is limiting requests. The usage limit of the account may be used up. Usage shows when it starts again; then resume the run.";
  if (/authentication|\b401\b/i.test(error)) return "The run stopped because the model provider did not accept the account. Check it in the settings.";
  return "The run stopped on an error in the agent backend. The log shows more: mirage cli logs langgraph";
}

interface RunRecord { run_id: string; status: string; created_at: string; updated_at: string }
export const isActive = ({ status }: { status: string }): boolean => status === "running" || status === "pending";

export function lastRun(runs: RunRecord[]): LastRun | null {
  const [run] = [...runs].sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at));
  return run ? { id: run.run_id, status: run.status, endedAt: isActive(run) ? null : run.updated_at } : null;
}

/** Return items that changed since the last call and remember what was sent. */
export function diffItems(sent: Map<string, string>, items: Item[]): Item[] {
  return items.filter((item) => {
    const encoded = JSON.stringify(item);
    if (sent.get(item.id) === encoded) return false;
    sent.set(item.id, encoded);
    return true;
  });
}

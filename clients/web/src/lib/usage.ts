/** Tokens the model wrote, and tokens it had to read for that. */
export interface Tokens { answers: number; written: number; read: number }
export interface LimitWindow { key: string; name: string; /** Part of the limit, 0 to 1. */ used: number; resetsAt: number | null }
export interface Limits { at: number; windows: LimitWindow[] }
export interface UsageDay extends Tokens { day: string }
export interface UsageModel extends Tokens { model: string }
export interface EngagementUsage extends Tokens { id: string; name: string; agents: Array<Tokens & { agent: string }> }
export interface Usage { limits: Limits | null; /** Null when the gateway database cannot be read. */ gateway: { days: UsageDay[]; models: UsageModel[] } | null; engagements: EngagementUsage[] }

const isDict = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const count = (value: unknown) => (typeof value === "number" && value > 0 ? value : 0);
export const noTokens = (): Tokens => ({ answers: 0, written: 0, read: 0 });
export function addTokens(sum: Tokens, more: Tokens): void { sum.answers += more.answers; sum.written += more.written; sum.read += more.read; }

function windowName(key: string): string {
  const [length, ...model] = key.split("_");
  const name = length === "5h" ? "5 hours" : length === "7d" ? "Week" : length;
  return model.length ? `${name}, ${model.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ")}` : name;
}

/** The limits the gateway saved from the last answer of the model. */
export function parseLimits(saved: unknown): Limits | null {
  if (!isDict(saved) || typeof saved.at !== "number" || !isDict(saved.limits)) return null;
  const windows = Object.entries(saved.limits).flatMap(([key, value]) => (isDict(value) && typeof value.utilization === "number"
    ? [{ key, name: windowName(key), used: Math.max(0, value.utilization), resetsAt: typeof value.reset === "number" ? value.reset * 1000 : null }] : []));
  return windows.length ? { at: saved.at * 1000, windows: windows.sort((a, b) => a.key.localeCompare(b.key)) } : null;
}

/** Tokens per agent, from the event log of an engagement. */
export function agentUsage(log: string): EngagementUsage["agents"] {
  const agents = new Map<string, Tokens>();
  for (const line of log.split("\n")) {
    if (!line.includes('"llm.response"')) continue;
    let event: unknown;
    try { event = JSON.parse(line); } catch { continue; } // The last line may still be being written.
    if (!isDict(event) || event.type !== "llm.response") continue;
    const usage = isDict(event.payload) && isDict(event.payload.usage) ? event.payload.usage : {};
    const cache = isDict(usage.input_token_details) ? usage.input_token_details : {};
    // Runs from before the rename logged the main agent under its old name.
    const agent = event.agent === "decepticon" ? "mirage" : String(event.agent || "unknown");
    const sum = agents.get(agent) ?? noTokens();
    // Some providers include cached tokens in the input, others do not.
    const cached = count(cache.cache_read) + count(cache.cache_creation), input = count(usage.input_tokens);
    addTokens(sum, { answers: 1, written: count(usage.output_tokens), read: input >= cached ? input : input + cached });
    agents.set(agent, sum);
  }
  return [...agents].map(([agent, tokens]) => ({ agent, ...tokens })).sort((a, b) => b.written - a.written);
}

const dayKey = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;

/** The last days up to today, with the days on which nothing ran. */
export function fillDays(days: UsageDay[], total: number, now: Date): UsageDay[] {
  const known = new Map(days.map((day) => [day.day, day]));
  return Array.from({ length: total }, (_, index) => {
    const day = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (total - 1 - index)));
    return known.get(day) ?? { day, ...noTokens() };
  });
}

export function sumTokens(rows: Tokens[]): Tokens {
  const sum = noTokens();
  rows.forEach((row) => addTokens(sum, row));
  return sum;
}

export function shortCount(value: number): string {
  const size = (amount: number, unit: string) => `${amount < 9.95 ? amount.toFixed(1).replace(/\.0$/, "") : Math.round(amount)}${unit}`;
  if (value >= 999_500) return size(value / 1_000_000, "M");
  return value >= 1000 ? size(value / 1000, "k") : String(value);
}

export const modelName = (model: string) => (model.split("/").at(-1) ?? model).replace(/^claude-/, "Claude ").replace(/-(\d+)-(\d+)$/, " $1.$2").replace(/-(\d+)$/, " $1").replace(/^Claude (.)/, (_, first: string) => `Claude ${first.toUpperCase()}`);

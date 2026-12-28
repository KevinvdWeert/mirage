const isDict = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export interface ScopeEntry { target: string; type: string; notes: string }
export interface Rules { inScope: ScopeEntry[]; outOfScope: ScopeEntry[]; windows: Array<{ from: Date; to: Date }> }

function entries(...sources: unknown[]): ScopeEntry[] {
  const found = new Map<string, ScopeEntry>();
  for (const entry of sources.flatMap((source) => (Array.isArray(source) ? source : []))) {
    const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
    const target = isDict(entry) ? text(entry.target) : text(entry);
    if (target && !found.has(target)) found.set(target, { target, type: isDict(entry) ? text(entry.type) : "", notes: isDict(entry) ? text(entry.notes) : "" });
  }
  return [...found.values()];
}

/** The written rules and the ones Mirage enforces, as one list. */
export function readRules(roe: unknown): Rules {
  const written = isDict(roe) ? roe : {};
  const enforced = isDict(written.machine_enforcement) ? written.machine_enforcement : {};
  return {
    inScope: entries(written.in_scope, enforced.in_scope),
    outOfScope: entries(written.out_of_scope, enforced.out_of_scope),
    windows: (Array.isArray(enforced.authorized_windows) ? enforced.authorized_windows : []).filter(isDict).flatMap((entry) => {
      const from = new Date(String(entry.start)), to = new Date(String(entry.end));
      return Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) ? [] : [{ from, to }];
    }),
  };
}

const DAY = 86_400_000;
const days = (time: number) => { const count = Math.max(1, Math.ceil(time / DAY)); return `${count} day${count === 1 ? "" : "s"}`; };

/** Where now is in the authorized time. */
export function windowState(windows: Rules["windows"], now: number): { open: boolean; text: string } | null {
  if (!windows.length) return null;
  const current = windows.find((entry) => entry.from.getTime() <= now && now < entry.to.getTime());
  if (current) return { open: true, text: `Open, ${days(current.to.getTime() - now)} left` };
  const next = windows.map((entry) => entry.from.getTime()).filter((from) => from > now).sort((a, b) => a - b)[0];
  return next === undefined ? { open: false, text: "Closed" } : { open: false, text: `Opens in ${days(next - now)}` };
}

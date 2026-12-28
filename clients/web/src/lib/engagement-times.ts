export interface Period { from: number; to: number }
export interface EngagementTimes {
  /** Milliseconds of work per objective; absent when it was not recorded. */
  objectives: Record<string, number>;
  /** Work on any objective, counting parallel work once. */
  total: number;
  lastActivity: number | null;
}

/** Longer silence means the run was stopped or waiting, not working. */
export const IDLE_MS = 30 * 60_000;
const HOUR_MS = 3_600_000;

const isDict = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** When each objective was in progress, from the saved plan. */
export function workPeriods(plan: unknown, now: number): Map<string, Period[]> {
  const saved = isDict(plan) && isDict(plan.work_periods) ? plan.work_periods : {};
  const found = new Map<string, Period[]>();
  for (const [id, rows] of Object.entries(saved)) {
    const periods = (Array.isArray(rows) ? rows : []).filter(isDict).flatMap((row) => {
      const from = Date.parse(String(row.from));
      const to = row.to === null ? now : Date.parse(String(row.to));
      return from <= to ? [{ from, to }] : [];
    });
    if (periods.length) found.set(id, periods);
  }
  return found;
}

function merge(periods: Period[]): Period[] {
  const merged: Period[] = [];
  for (const period of [...periods].sort((a, b) => a.from - b.from)) {
    const last = merged.at(-1);
    if (last && period.from <= last.to) last.to = Math.max(last.to, period.to);
    else merged.push({ ...period });
  }
  return merged;
}

/** Time in these periods, without the parts in which nothing happened. */
export function workedTime(periods: Period[], activity: number[]): number {
  return merge(periods).reduce((sum, { from, to }) => {
    const moments = [from, ...activity.filter((at) => at > from && at < to).sort((a, b) => a - b), to];
    return sum + moments.slice(1).reduce((time, at, index) => (at - moments[index] <= IDLE_MS ? time + at - moments[index] : time), 0);
  }, 0);
}

export function engagementTimes(plan: unknown, activity: number[], now: number): EngagementTimes {
  const periods = workPeriods(plan, now);
  return {
    objectives: Object.fromEntries([...periods].map(([id, rows]) => [id, workedTime(rows, activity)])),
    total: workedTime([...periods.values()].flat(), activity),
    lastActivity: activity.length ? activity.reduce((last, at) => Math.max(last, at)) : null,
  };
}

/** Reports give whole hours. */
export function wholeHours(time: number): string {
  const hours = Math.round(time / HOUR_MS);
  return hours === 0 ? "Less than 1 hour" : `${hours} hour${hours === 1 ? "" : "s"}`;
}

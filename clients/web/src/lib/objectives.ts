interface ObjectiveState { status: string; outcome?: string | null }

/** The model provider refused this work, so it was never tested. */
export const isDeclined = (objective: ObjectiveState): boolean =>
  objective.status === "blocked" && objective.outcome === "provider-declined";

export const DECLINED_LABEL = "Not tested";
export const DECLINED_REASON = "The model provider declined this work. It says nothing about whether the target is safe.";

/** Work that will not change by itself. Declined work is still open. */
export const isResolved = (objective: ObjectiveState): boolean =>
  objective.status === "completed" || (objective.status === "blocked" && !isDeclined(objective));

export type PlanStatus = "completed" | "in-progress" | "pending" | "blocked" | "declined" | "cancelled";

export const PLAN_STATUS: Record<PlanStatus, string> = {
  completed: "Completed", "in-progress": "In progress", pending: "Pending", blocked: "Blocked", declined: DECLINED_LABEL, cancelled: "Cancelled",
};

export function planStatus(objective: ObjectiveState): PlanStatus {
  if (isDeclined(objective)) return "declined";
  return Object.hasOwn(PLAN_STATUS, objective.status) ? (objective.status as PlanStatus) : "pending";
}

/** What the plan is doing now, or what it can do next, in the given order. */
export function planFocus<T extends ObjectiveState & { id: string; blocked_by: string[] }>(objectives: T[]): { state: "now" | "next" | "waiting"; objectives: T[] } | null {
  const active = objectives.filter((objective) => objective.status === "in-progress");
  if (active.length) return { state: "now", objectives: active };
  const open = objectives.filter((objective) => planStatus(objective) === "pending");
  const done = new Set(objectives.filter((objective) => objective.status === "completed").map((objective) => objective.id));
  const ready = open.filter((objective) => objective.blocked_by.every((id) => done.has(id)));
  if (ready.length) return { state: "next", objectives: ready };
  return open.length ? { state: "waiting", objectives: open } : null;
}

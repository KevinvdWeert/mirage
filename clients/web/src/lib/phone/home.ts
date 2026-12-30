import { severityRank } from "@/lib/finding-links";
import { PLAN_STATUS, planStatus, type PlanStatus } from "@/lib/objectives";

const SEVERITIES = [["critical", "Critical"], ["high", "High"], ["medium", "Medium"], ["low", "Low"]] as const;
export interface SeverityCount { severity: string; name: string; count: number }

/** The four that matter are always there, so a zero is news too. */
export function countSeverities(findings: Array<{ severity: string }>): SeverityCount[] {
  const counts: SeverityCount[] = SEVERITIES.map(([severity, name]) => ({ severity, name, count: findings.filter((finding) => finding.severity.toLowerCase() === severity).length }));
  const other = findings.length - counts.reduce((sum, { count }) => sum + count, 0);
  return other ? [...counts, { severity: "other", name: "Other", count: other }] : counts;
}

const foundAt = ({ discoveredAt }: { discoveredAt?: string }) => Date.parse(discoveredAt ?? "") || 0;

/** The most severe first, and of those the newest. A finding without a date comes after the others. */
export const worstFirst = <T extends { severity: string; discoveredAt?: string }>(findings: T[]): T[] =>
  [...findings].sort((a, b) => severityRank(a.severity) - severityRank(b.severity) || foundAt(b) - foundAt(a));

const OPEN: PlanStatus[] = ["in-progress", "pending", "blocked", "declined"];

/** Cancelled steps no longer belong to the plan. */
export function countPlan(objectives: Array<{ status: string; outcome?: string | null }>): { done: number; total: number; words: string } {
  const statuses = objectives.map(planStatus).filter((status) => status !== "cancelled");
  const words = OPEN.flatMap((status) => {
    const count = statuses.filter((entry) => entry === status).length;
    return count ? [`${count} ${PLAN_STATUS[status].toLowerCase()}`] : [];
  });
  return { done: statuses.filter((status) => status === "completed").length, total: statuses.length, words: words.join(", ") };
}

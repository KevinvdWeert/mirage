import type { Objective } from "./workspace-run/types";

const SEVERITIES = ["critical", "high", "medium", "low"];
/** Most severe first; anything unknown comes last. */
export const severityRank = (severity: string) => { const rank = SEVERITIES.indexOf(severity.toLowerCase()); return rank < 0 ? SEVERITIES.length : rank; };

/** An objective names the files that support its result; a finding is one of them. */
export const isFoundBy = (objective: Objective, findingId: string) => objective.evidence.some((path) => path.endsWith(`/findings/${findingId}.md`));

export function findingsOf<T extends { id: string; severity: string }>(objective: Objective, findings: T[]): T[] {
  return findings.filter((finding) => isFoundBy(objective, finding.id)).sort((a, b) => severityRank(a.severity) - severityRank(b.severity));
}

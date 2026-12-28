import type { EngagementDocuments } from "./engagement-documents";
import { parseFrontmatter } from "./finding-document";
import { severityRank } from "./finding-links";
import { parseObjectives } from "./workspace-run/projection";
import type { EngagementUsage } from "./usage";
import type { Objective } from "./workspace-run/types";

/** A finding without its text. */
export interface FindingHead { id: string; title: string; severity: string; status: string; asset: string }

export function findingHeads(documents: EngagementDocuments["findings"]): FindingHead[] {
  return documents.map(({ id, content }) => {
    const { metadata, body } = parseFrontmatter(content);
    return {
      id, title: metadata.title ?? /^\s*# (.+)/.exec(body)?.[1] ?? id, severity: metadata.severity ?? "unspecified",
      status: (metadata.verification_status ?? "").replaceAll("_", " "), asset: metadata.asset ?? "",
    };
  }).sort((a, b) => severityRank(a.severity) - severityRank(b.severity));
}

export function savedObjectives(opplan: unknown): Objective[] {
  return parseObjectives(typeof opplan === "object" && opplan !== null && "objectives" in opplan ? opplan.objectives : []);
}

export interface EngagementSummary {
  name: string; roe: unknown; objectives: Objective[]; findings: FindingHead[]; notes: string[];
  /** Whole hours, as text. */
  worked: string; lastActivity: number | null; usage: EngagementUsage;
}

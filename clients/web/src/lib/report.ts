import type { EngagementDocuments } from "./engagement-documents";
import { engagementTimes, wholeHours } from "./engagement-times";
import { parseFrontmatter } from "./finding-document";
import { severityRank } from "./finding-links";
import { DECLINED_REASON, PLAN_STATUS, isDeclined, planStatus } from "./objectives";
import { orderPlan } from "./plan-graph";
import type { Objective } from "./workspace-run/types";

const isDict = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []);
const sentence = (value: string) => { const text = value.replaceAll("_", " ").replaceAll("-", " "); return text.charAt(0).toUpperCase() + text.slice(1); };
const day = (value: Date, timeZone?: string) => value.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone });
const count = (total: number, one: string) => `${total} ${one}${total === 1 ? "" : "s"}`;

function testWindow(windows: unknown): string {
  const days = (Array.isArray(windows) ? windows : []).filter(isDict).flatMap((entry) => {
    const start = new Date(String(entry.start)), end = new Date(String(entry.end));
    return Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) ? [] : [`${day(start, "UTC")} to ${day(end, "UTC")}`];
  });
  return days.join(", ");
}

/** What the report says, taken only from what the agents recorded. */
export function reportOf({ planDocs, findings: documents }: EngagementDocuments, activity: number[], now: Date) {
  const saved = isDict(planDocs.opplan) && Array.isArray(planDocs.opplan.objectives) ? planDocs.opplan.objectives.filter(isDict) : [];
  const ordered = orderPlan(saved.map((row) => ({ ...row, title: String(row.title ?? ""), outcome: String(row.outcome ?? ""), blocked_by: strings(row.blocked_by) }) as unknown as Objective)).objectives;
  const times = engagementTimes(planDocs.opplan, activity, now.getTime());
  const recorded = Object.keys(times.objectives).length > 0;
  const rules = isDict(planDocs.roe) && isDict(planDocs.roe.machine_enforcement) ? planDocs.roe.machine_enforcement : {};

  const findings = documents.map(({ id, content }) => {
    const { metadata, body } = parseFrontmatter(content);
    const heading = /^\s*# (.+)\n?/.exec(body);
    const facts: Array<[string, string]> = [
      ["Severity", sentence(metadata.severity ?? "")], ["Status", sentence(metadata.verification_status ?? "")],
      ["Affected", metadata.asset ?? ""], ["Type", metadata.class ?? ""], ["Reference", metadata.id ?? ""],
    ];
    return {
      key: id, title: metadata.title ?? heading?.[1] ?? id, severity: sentence(metadata.severity ?? "unspecified"),
      status: sentence(metadata.verification_status ?? "") || "Not recorded", unverified: metadata.verification_status === "unverified",
      facts: facts.filter(([, value]) => value), body: heading ? body.slice(heading[0].length) : body,
    };
  }).sort((a, b) => severityRank(a.severity) - severityRank(b.severity));

  const open = ordered.filter((objective) => ["pending", "in-progress"].includes(planStatus(objective))).length;
  const unverified = findings.filter((finding) => finding.unverified).length;
  const levels = [...new Set(findings.map((finding) => finding.severity))].map((level) => `${findings.filter((finding) => finding.severity === level).length} ${level.toLowerCase()}`);
  return {
    date: day(now),
    window: testWindow(rules.authorized_windows),
    total: recorded ? wholeHours(times.total) : "",
    summary: `${findings.length ? `The assessment recorded ${count(findings.length, "finding")}: ${levels.join(", ")}.` : "The assessment recorded no findings."}${ordered.length ? ` Completed objectives: ${ordered.filter((objective) => objective.status === "completed").length} of ${ordered.length}.` : ""}`,
    notes: [
      ...(open ? [`This is an interim report: ${count(open, "objective")} ${open === 1 ? "is" : "are"} still open.`] : []),
      ...(unverified ? [`${unverified === findings.length ? "None of the findings have" : `${unverified} of the findings ${unverified === 1 ? "has" : "have"} not`} been verified${unverified === findings.length ? " yet" : ""}.`] : []),
    ],
    inScope: strings(rules.in_scope), outOfScope: strings(rules.out_of_scope),
    objectives: ordered.map((objective) => ({
      id: objective.id, title: objective.title, status: PLAN_STATUS[planStatus(objective)],
      time: objective.id in times.objectives ? wholeHours(times.objectives[objective.id]) : planStatus(objective) === "pending" ? "" : "Not recorded",
    })),
    declined: ordered.filter(isDeclined).map((objective) => objective.title), declinedReason: DECLINED_REASON,
    findings,
  };
}

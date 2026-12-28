import { parseFrontmatter } from "./finding-document";
import { DECLINED_REASON, isDeclined } from "./objectives";

export function engagementMarkdown(data: Record<string, unknown>): string {
  const eng = data.engagement as Record<string, unknown>;
  const findings = data.findings as Array<{ id: string; content: string }>;
  const planDocs = data.planDocs as Record<string, unknown>;

  const lines: string[] = [
    `# ${eng.name} — Engagement Export`,
    "",
    `**Status:** ${eng.status}`,
    `**Target:** ${eng.targetValue} (${eng.targetType})`,
    `**Created:** ${eng.createdAt}`,
    "",
  ];

  if (planDocs.opplan) {
    const opplan = planDocs.opplan as { objectives?: Array<{ id: string; title: string; status: string; outcome?: string | null }> };
    lines.push("## OPPLAN", "");
    lines.push("| ID | Title | Status |", "|---|---|---|");
    for (const obj of opplan.objectives ?? []) {
      const status = isDeclined(obj) ? "not tested, declined by the model provider" : obj.status;
      lines.push(`| ${obj.id} | ${obj.title.replaceAll("|", "\\|")} | ${status} |`);
    }
    lines.push("");
    const declined = (opplan.objectives ?? []).filter(isDeclined);
    if (declined.length > 0) lines.push("## Not tested", "", DECLINED_REASON, "", ...declined.map((obj) => `- ${obj.title}`), "");
  }

  if (findings.length > 0) {
    lines.push("## Findings", "");
    for (const f of findings) {
      lines.push(...findingSection(f), "");
    }
  }

  return lines.join("\n");
}

/** Keep the headings of a finding below its own title in the export. */
function nestHeadings(markdown: string): string {
  let fence = "";
  return markdown.split("\n").map((line) => {
    const mark = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    if (mark && !fence) fence = mark;
    else if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = "";
    else if (!fence) return line.replace(/^(#{1,6})(?= )/, (level) => "#".repeat(Math.min(6, level.length + 3)));
    return line;
  }).join("\n");
}

function findingSection(finding: { id: string; content: string }): string[] {
  const { metadata, body } = parseFrontmatter(finding.content);
  const facts = [["Severity", metadata.severity], ["Verification", metadata.verification_status], ["Report", metadata.report_status], ["Asset", metadata.asset]]
    .flatMap(([label, value]) => (value ? [`- **${label}:** ${value}`] : []));
  return [`### ${metadata.title ?? finding.id}`, "", ...facts, ...(facts.length > 0 ? [""] : []), nestHeadings(body).trim()];
}

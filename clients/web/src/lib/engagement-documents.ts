import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isFindingDocument } from "./finding-document";
import { resolveEngagementDir } from "./workspace";

const PLAN_DOCS = ["roe", "conops", "deconfliction", "opplan", "threat-profile", "contact", "data-handling", "abort", "cleanup"];

export interface EngagementDocuments {
  planDocs: Record<string, unknown>;
  findings: Array<{ id: string; content: string }>;
}

export function engagementDir(name: string): string {
  return resolveEngagementDir(name, process.env.WORKSPACE_PATH ?? path.join(process.env.HOME ?? "", ".mirage", "workspace"));
}

export async function readPlanDocument(name: string, document: string): Promise<unknown> {
  try {
    return JSON.parse(await fs.readFile(path.join(engagementDir(name), "plan", `${document}.json`), "utf-8"));
  } catch {
    return undefined; // Not written yet, or not readable.
  }
}

/** The plan and the findings of an engagement, as the agents saved them. */
export async function readEngagementDocuments(name: string): Promise<EngagementDocuments> {
  const planDocs: Record<string, unknown> = {};
  for (const document of PLAN_DOCS) {
    const content = await readPlanDocument(name, document);
    if (content !== undefined) planDocs[document] = content;
  }
  const findings: EngagementDocuments["findings"] = [];
  const folder = path.join(engagementDir(name), "findings");
  for (const file of (await fs.readdir(folder).catch(() => [])).sort()) {
    if (!file.endsWith(".md")) continue;
    const content = await fs.readFile(path.join(folder, file), "utf-8").catch(() => null);
    if (content !== null && isFindingDocument(file, content)) findings.push({ id: file.slice(0, -3), content });
  }
  return { planDocs, findings };
}

/** When the agents did anything, in milliseconds. */
export async function readActivity(name: string): Promise<number[]> {
  const log = await fs.readFile(path.join(engagementDir(name), "events.jsonl"), "utf-8").catch(() => "");
  return Array.from(log.matchAll(/^\{"ts": ?(\d+(?:\.\d+)?)/gm), (match) => Number(match[1]) * 1000);
}

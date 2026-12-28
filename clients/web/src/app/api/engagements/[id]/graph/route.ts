import { NextResponse } from "next/server";
import { attackMap, type KnowledgeGraph } from "@/lib/attack-map";
import { readEngagementDocuments } from "@/lib/engagement-documents";
import { findingHeads, savedObjectives } from "@/lib/engagement-overview";
import { readRules } from "@/lib/rules-of-engagement";
import { requireEngagement, respond } from "@/lib/workspace-run/server";

const EMPTY: KnowledgeGraph = { nodes: [], edges: [] };
const LIMIT = 200;

/**
 * What the agents stored about this engagement. Only nodes that carry its name
 * are read, so one engagement never shows the knowledge of another.
 */
async function readKnowledge(engagement: string): Promise<KnowledgeGraph> {
  const password = process.env.NEO4J_PASSWORD;
  // The published default password means the store is not set up safely.
  if (!password || password === "mirage-graph") return EMPTY;
  const { default: neo4j } = await import("neo4j-driver");
  const driver = neo4j.driver(process.env.NEO4J_URI ?? "bolt://neo4j:7687", neo4j.auth.basic(process.env.NEO4J_USER ?? "neo4j", password), { connectionTimeout: 4000, maxTransactionRetryTime: 0, disableLosslessIntegers: true });
  const session = driver.session({ database: "neo4j", defaultAccessMode: neo4j.session.READ });
  try {
    const nodes = await session.run("MATCH (n) WHERE n.engagement = $engagement RETURN elementId(n) AS id, labels(n) AS labels, properties(n) AS properties LIMIT $limit", { engagement, limit: neo4j.int(LIMIT) });
    if (!nodes.records.length) return EMPTY;
    const edges = await session.run("MATCH (n)-[r]->(m) WHERE n.engagement = $engagement AND m.engagement = $engagement RETURN elementId(n) AS source, elementId(m) AS target LIMIT $limit", { engagement, limit: neo4j.int(LIMIT * 3) });
    return {
      nodes: nodes.records.map((record) => {
        const properties = record.get("properties") as Record<string, unknown>;
        const type = String((record.get("labels") as string[])[0] ?? "Item");
        const label = ["hostname", "ip", "name", "title", "cve_id", "username"].map((key) => properties[key]).find((value) => typeof value === "string" && value);
        return { id: String(record.get("id")), type, label: String(label ?? type), properties };
      }),
      edges: edges.records.map((record) => ({ source: String(record.get("source")), target: String(record.get("target")) })),
    };
  } finally {
    await session.close();
    await driver.close();
  }
}

/** The attack map: the plan, scope and findings on disk, with what agents stored. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return respond(async () => {
    const { name } = await requireEngagement((await params).id);
    const [documents, graph] = await Promise.all([
      readEngagementDocuments(name),
      readKnowledge(name).catch((error: unknown) => {
        console.error("[graph]", error instanceof Error ? error.message : error);
        return EMPTY; // The map is still useful without it.
      }),
    ]);
    return NextResponse.json(attackMap({
      name, graph, hosts: readRules(documents.planDocs.roe).inScope.map((entry) => entry.target),
      objectives: savedObjectives(documents.planDocs.opplan), findings: findingHeads(documents.findings),
    }));
  });
}

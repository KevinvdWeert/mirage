import type { FindingHead } from "./engagement-overview";
import { isFoundBy } from "./finding-links";
import { PLAN_STATUS, planStatus } from "./objectives";
import { orderPlan, type PlanEdge } from "./plan-graph";
import type { Objective } from "./workspace-run/types";

export type MapKind = "target" | "host" | "test" | "finding" | "discovered";
export const MAP_COLUMNS: Record<MapKind, string> = { target: "Target", host: "Hosts in scope", test: "What was tried", finding: "What was found", discovered: "Discovered" };

export interface MapNode {
  id: string; kind: MapKind; title: string; note: string; text: string; facts: Array<[string, string]>;
  status?: string; severity?: string; x: number; y: number;
}
export interface AttackMap { nodes: MapNode[]; edges: PlanEdge[] }
/** What agents stored in the knowledge graph. */
export interface KnowledgeGraph { nodes: Array<{ id: string; label: string; type: string; properties: Record<string, unknown> }>; edges: Array<{ source: string; target: string }> }

export const NODE_WIDTH = 236, NODE_HEIGHT = 62;
const COLUMN = NODE_WIDTH + 84, ROW = NODE_HEIGHT + 14;

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The host itself, not a longer name that ends or starts with it. */
export function mentions(text: string, host: string): boolean {
  return new RegExp(`(?<![\\w*.-])${escape(host)}(?![\\w-]|\\.\\w)`, "i").test(text);
}

export function attackMap({ name, hosts, objectives, findings, graph }: {
  name: string; hosts: string[]; objectives: Objective[]; findings: FindingHead[]; graph: KnowledgeGraph;
}): AttackMap {
  const nodes: Array<Omit<MapNode, "x" | "y">> = [{ id: "target", kind: "target", title: name, note: hosts.length ? `${hosts.length} host${hosts.length === 1 ? "" : "s"} in scope` : "No scope yet", text: "", facts: [] }];
  const edges: PlanEdge[] = [];
  const link = (from: string, to: string) => { if (from !== to && !edges.some((edge) => edge.from === from && edge.to === to)) edges.push({ from, to }); };

  // Planning and reporting touch no host, so they are not part of the attack.
  const tests = orderPlan(objectives).objectives.filter((objective) => objective.phase !== "reporting");
  const touched = new Map(tests.map((objective) => {
    const text = [objective.title, objective.description, objective.outcome, objective.notes, ...objective.acceptance_criteria].join("\n");
    const assets = findings.filter((finding) => isFoundBy(objective, finding.id)).map((finding) => finding.asset);
    const own = hosts.filter((host) => mentions(text, host) || assets.some((asset) => mentions(asset, host)));
    return [objective.id, own.length > hosts.length / 2 ? [] : own] as const;
  }));
  const used = new Set([...touched.values()].flat());
  // Tests of everything get their own row, so their lines do not run behind the hosts.
  const everything = hosts.length && [...touched.values()].some((on) => !on.length) ? "all" : "target";
  if (everything === "all") {
    nodes.push({ id: "all", kind: "host", title: "All hosts", note: "Tests of the whole target", text: "", facts: [] });
    link("target", "all");
  }
  for (const host of [...hosts].sort((a, b) => Number(used.has(b)) - Number(used.has(a)))) {
    nodes.push({ id: `host:${host}`, kind: "host", title: host, note: used.has(host) ? "" : "Not named in a test", text: "", facts: [] });
    link("target", `host:${host}`);
  }
  for (const objective of tests) {
    const id = `test:${objective.id}`, on = touched.get(objective.id) ?? [];
    nodes.push({
      id, kind: "test", title: objective.title, note: PLAN_STATUS[planStatus(objective)], status: planStatus(objective), text: objective.description,
      facts: [["Hosts", on.join(", ") || "The whole target"], ["Techniques", objective.mitre.join(", ")]],
    });
    if (on.length) on.forEach((host) => link(`host:${host}`, id));
    else link(everything, id);
  }
  for (const finding of findings) {
    const id = `finding:${finding.id}`;
    nodes.push({ id, kind: "finding", title: finding.title, note: [finding.severity, finding.status].filter(Boolean).join(", "), severity: finding.severity.toLowerCase(), text: "", facts: [["Affected", finding.asset]] });
    const from = tests.filter((objective) => isFoundBy(objective, finding.id)).map((objective) => `test:${objective.id}`);
    const on = hosts.filter((host) => mentions(finding.asset, host)).map((host) => `host:${host}`);
    for (const source of from.length ? from : on.length ? on : ["target"]) link(source, id);
  }

  // A host the agents stored is the same host as the one in scope.
  const known = new Map(graph.nodes.map((node) => [node.id, hosts.includes(node.label) ? `host:${node.label}` : `kg:${node.id}`]));
  for (const node of graph.nodes) {
    if (hosts.includes(node.label)) continue;
    const facts = Object.entries(node.properties).filter(([key, value]) => key !== "engagement" && ["string", "number", "boolean"].includes(typeof value)).slice(0, 12);
    nodes.push({ id: `kg:${node.id}`, kind: "discovered", title: node.label, note: node.type, text: "", facts: facts.map(([key, value]) => [key.replaceAll("_", " "), String(value).slice(0, 300)]) });
  }
  for (const edge of graph.edges) {
    const from = known.get(edge.source), to = known.get(edge.target);
    if (from && to) link(from, to);
  }

  const columns = (Object.keys(MAP_COLUMNS) as MapKind[]).map((kind) => nodes.filter((node) => node.kind === kind)).filter((column) => column.length);
  const tallest = Math.max(...columns.map((column) => column.length));
  return {
    nodes: columns.flatMap((column, x) => column.map((node, y) => ({ ...node, x: x * COLUMN, y: (y + (tallest - column.length) / 2) * ROW }))),
    edges,
  };
}

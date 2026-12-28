import assert from "node:assert/strict";
import { test } from "node:test";
import { attackMap, mentions } from "./attack-map";
import { findingHeads, savedObjectives } from "./engagement-overview";

const findings = findingHeads([{ id: "medium_01", content: '---\ntitle: "Open webhook"\nseverity: medium\nverification_status: unverified\nasset: app.a.test\n---\n# x' }]);
const objectives = savedObjectives({ objectives: [
  { id: "scan", title: "Scan b.test", status: "completed", phase: "recon" },
  { id: "hook", title: "Webhooks", status: "completed", phase: "initial-access", evidence_refs: ["/workspace/findings/medium_01.md"] },
  { id: "all", title: "Check a.test, app.a.test, b.test", status: "completed", phase: "recon" },
  { id: "report", title: "Report", status: "pending", phase: "reporting" },
] });
const input = { name: "demo", hosts: ["a.test", "app.a.test", "b.test"], objectives, findings, graph: { nodes: [], edges: [] } };

test("a host is not found inside a longer name", () => {
  assert.equal(mentions("GET https://app.a.test/x", "app.a.test"), true);
  assert.equal(mentions("GET https://app.a.test/x", "a.test"), false);
  assert.equal(mentions("a.test.example", "a.test"), false);
  assert.equal(mentions("Only a.test.", "a.test"), true);
});

test("the map runs from the target to what was found", () => {
  const { nodes, edges } = attackMap(input);
  const has = (from: string, to: string) => edges.some((edge) => edge.from === from && edge.to === to);
  assert.ok(has("host:b.test", "test:scan"));
  assert.ok(has("host:app.a.test", "test:hook"), "the host comes from the finding");
  assert.ok(has("test:hook", "finding:medium_01"));
  assert.ok(has("target", "all") && has("all", "test:all"), "a test of everything has its own row");
  assert.equal(nodes.some((node) => node.id === "test:report"), false);
  assert.ok(edges.every((edge) => nodes.some((node) => node.id === edge.from) && nodes.some((node) => node.id === edge.to)));
  assert.equal(new Set(nodes.map((node) => `${node.x} ${node.y}`)).size, nodes.length);
});

test("stored knowledge joins the hosts it is about", () => {
  const graph = { nodes: [{ id: "1", label: "b.test", type: "Host", properties: {} }, { id: "2", label: "ssh", type: "Service", properties: { port: 22, engagement: "demo" } }], edges: [{ source: "1", target: "2" }] };
  const { nodes, edges } = attackMap({ ...input, graph });
  assert.ok(edges.some((edge) => edge.from === "host:b.test" && edge.to === "kg:2"));
  assert.equal(nodes.filter((node) => node.title === "b.test").length, 1);
  assert.deepEqual(nodes.find((node) => node.id === "kg:2")?.facts, [["port", "22"]]);
});

test("a new engagement gives a map with only the target", () => {
  assert.equal(attackMap({ name: "new", hosts: [], objectives: [], findings: [], graph: { nodes: [], edges: [] } }).nodes.length, 1);
});

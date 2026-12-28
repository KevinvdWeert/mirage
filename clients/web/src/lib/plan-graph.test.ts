import assert from "node:assert/strict";
import { test } from "node:test";
import { orderPlan, placePlan, planPath, planStep } from "./plan-graph";
import type { Objective } from "./workspace-run/types";

const objective = (id: string, blocked_by: string[] = [], priority = 1): Objective => ({
  id, blocked_by, title: `Title ${id}`, status: "pending", phase: "", priority, description: "", acceptance_criteria: [],
  mitre: [], opsec: "", opsec_notes: "", c2_tier: "", outcome: "", notes: "", owner: "", evidence: [],
});
// The shape of a real assessment, stored with the report first.
const plan = [
  objective("report", ["verify"], 5), objective("direct", ["map"]), objective("admin", ["key"], 2), objective("hooks", ["map"], 2),
  objective("map", ["scope"]), objective("key", ["map"]), objective("scope"), objective("verify", ["direct", "key", "admin", "hooks", "public"], 4), objective("public", ["map"], 3),
];

test("the plan reads from first to last", () => {
  const order = orderPlan(plan);
  const ids = order.objectives.map((entry) => entry.id);
  assert.equal(ids.length, plan.length);
  assert.deepEqual([ids[0], ids[1], ids.at(-2), ids.at(-1)], ["scope", "map", "verify", "report"]);
  for (const entry of plan) for (const parent of entry.blocked_by) assert.ok(ids.indexOf(parent) < ids.indexOf(entry.id));
});

test("lines show real dependencies and leave out implied ones", () => {
  const { edges } = orderPlan(plan);
  const into = (id: string) => edges.filter((edge) => edge.to === id).map((edge) => edge.from).sort();
  assert.deepEqual(into("verify"), ["admin", "direct", "hooks", "public"]);
  assert.deepEqual(into("admin"), ["key"]);
});

test("the graph fits its panel and nothing overlaps", () => {
  const order = orderPlan(plan);
  for (const [width, titles] of [[1200, true], [920, true], [420, false]] as const) {
    const placed = placePlan(order, width);
    assert.ok(placed.width <= width + 0.5, `${placed.width} in ${width}`);
    assert.equal(placed.titles, titles);
    assert.equal(placed.edges.length, order.edges.length);
    for (const a of placed.nodes) for (const b of placed.nodes) {
      if (a !== b && a.x === b.x) assert.ok(Math.abs(a.y - b.y) >= placed.nodeHeight, `${a.objective.id} and ${b.objective.id}`);
    }
    // A line that passes a column keeps clear of the objectives in it.
    const admin = placed.nodes.find((node) => node.objective.id === "admin");
    const passing = placed.edges.find((edge) => edge.from === "public" && edge.to === "verify");
    const lane = Number(passing?.path.match(/ ([\d.]+)H/)?.[1]);
    assert.ok(admin && (lane < admin.y || lane > admin.y + placed.nodeHeight));
  }
  assert.ok(placePlan(order, 340, true).width <= 340);
});

test("an objective shows what it waits for and what waits for it", () => {
  assert.deepEqual([...planPath(orderPlan(plan).edges, "key")].sort(), ["admin", "key", "map", "report", "scope", "verify"]);
});

test("unusual plans do not break the graph", () => {
  assert.equal(placePlan(orderPlan([]), 900).nodes.length, 0);
  assert.equal(placePlan(orderPlan([objective("a", ["b", "a"]), objective("b", ["a", "gone"])]), 900).nodes.length, 2);
  assert.equal(placePlan(orderPlan([objective("solo")]), 900).nodes[0].number, 1);
});

test("arrow keys follow the lines", () => {
  const placed = placePlan(orderPlan(plan), 920);
  assert.equal(planStep(placed, "scope", "ArrowRight"), "map");
  assert.equal(planStep(placed, "key", "ArrowRight"), "admin");
  assert.equal(planStep(placed, "public", "ArrowRight"), "verify");
  assert.equal(planStep(placed, "admin", "ArrowLeft"), "key");
  assert.equal(planStep(placed, "scope", "ArrowLeft"), null);
  assert.equal(planStep(placed, "map", "ArrowDown"), null);
  assert.deepEqual([planStep(placed, "key", "Home"), planStep(placed, "key", "End")], ["scope", "report"]);
  const column = placed.nodes.filter((node) => node.x === placed.nodes.find((entry) => entry.objective.id === "key")?.x);
  for (let index = 1; index < column.length; index++) assert.equal(planStep(placed, column[index - 1].objective.id, "ArrowDown"), column[index].objective.id);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { countPlan, countSeverities, worstFirst } from "./home";

test("findings are counted per severity, also the ones with a name we do not know", () => {
  const counts = countSeverities(["high", "HIGH", "low", "informational", ""].map((severity) => ({ severity })));
  assert.deepEqual(counts, [
    { severity: "critical", name: "Critical", count: 0 }, { severity: "high", name: "High", count: 2 },
    { severity: "medium", name: "Medium", count: 0 }, { severity: "low", name: "Low", count: 1 }, { severity: "other", name: "Other", count: 2 },
  ]);
  assert.deepEqual(countSeverities([]).map(({ severity }) => severity), ["critical", "high", "medium", "low"], "no empty rest");
});

test("the plan is summed up in its own words, and declined work is not counted as done", () => {
  const plan = [{ status: "completed" }, { status: "completed" }, { status: "in-progress" }, { status: "blocked", outcome: "provider-declined" }, { status: "cancelled" }];
  assert.deepEqual(countPlan(plan), { done: 2, total: 4, words: "1 in progress, 1 not tested" });
  assert.deepEqual(countPlan([{ status: "completed" }]), { done: 1, total: 1, words: "" });
  assert.deepEqual(countPlan([]), { done: 0, total: 0, words: "" });
});

test("the worst finding comes first, and of the same severity the newest", () => {
  const found = [
    { id: "old", severity: "high", discoveredAt: "2026-12-28T10:00:00Z" }, { id: "low", severity: "low", discoveredAt: "2026-12-30T10:00:00Z" },
    { id: "undated", severity: "high" }, { id: "new", severity: "high", discoveredAt: "2026-12-29T10:00:00+01:00" }, { id: "odd", severity: "high", discoveredAt: "yesterday" },
  ];
  assert.deepEqual(worstFirst(found).map(({ id }) => id), ["new", "old", "undated", "odd", "low"]);
  assert.equal(found[0].id, "old", "the list itself stays as it is");
});

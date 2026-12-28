import assert from "node:assert/strict";
import { test } from "node:test";
import { readRules, windowState } from "./rules-of-engagement";

const at = (value: string) => Date.parse(value);

test("enforced and written scope become one list without doubles", () => {
  const rules = readRules({
    in_scope: [{ target: "a.test", type: "domain", notes: "Main site" }],
    machine_enforcement: { in_scope: ["a.test", "b.test"], out_of_scope: ["c.test"], authorized_windows: [{ start: "2026-12-28T00:00:00Z", end: "2027-01-04T00:00:00Z" }, { start: "soon" }] },
  });
  assert.deepEqual(rules.inScope.map((entry) => [entry.target, entry.notes]), [["a.test", "Main site"], ["b.test", ""]]);
  assert.deepEqual(rules.outOfScope.map((entry) => entry.target), ["c.test"]);
  assert.equal(rules.windows.length, 1);
  assert.deepEqual(windowState(rules.windows, at("2026-12-28T18:00:00Z")), { open: true, text: "Open, 7 days left" });
  assert.deepEqual(windowState(rules.windows, at("2026-12-27T12:00:00Z")), { open: false, text: "Opens in 1 day" });
  assert.deepEqual(windowState(rules.windows, at("2027-01-04T00:00:00Z")), { open: false, text: "Closed" });
});

test("missing or damaged rules give an empty scope", () => {
  for (const value of [undefined, null, [], { machine_enforcement: "off" }]) assert.deepEqual(readRules(value), { inScope: [], outOfScope: [], windows: [] });
  assert.equal(windowState([], 0), null);
});

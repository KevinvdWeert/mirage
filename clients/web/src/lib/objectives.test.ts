import assert from "node:assert/strict";
import { test } from "node:test";
import { engagementMarkdown } from "./engagement-markdown";
import { isDeclined, isResolved, planFocus } from "./objectives";

const declined = { id: "a1", title: "Login | portal", status: "blocked", outcome: "provider-declined" };

test("declined work is not tested and not resolved", () => {
  assert.equal(isDeclined(declined), true);
  assert.equal(isResolved(declined), false);
  assert.equal(isDeclined({ status: "in-progress", outcome: "provider-declined" }), false);
  assert.equal(isResolved({ status: "blocked", outcome: "scope-refused" }), true);
  assert.equal(isResolved({ status: "completed" }), true);
  assert.equal(isResolved({ status: "pending" }), false);
});

test("the export names what was not tested", () => {
  const engagement = { name: "demo" };
  const text = engagementMarkdown({ engagement, findings: [], planDocs: { opplan: { objectives: [declined] } } });
  assert.match(text, /\| a1 \| Login \\\| portal \| not tested, declined by the model provider \|/);
  assert.match(text, /## Not tested\n\n[^\n]+\n\n- Login \| portal/);
  const clean = engagementMarkdown({ engagement, findings: [], planDocs: { opplan: { objectives: [{ ...declined, status: "completed", outcome: "no-finding" }] } } });
  assert.doesNotMatch(clean, /Not tested/);
});

test("the plan says what happens now, next, or what it waits for", () => {
  const entry = (id: string, status: string, blocked_by: string[] = [], outcome = "") => ({ id, status, blocked_by, outcome });
  const focus = (...plan: ReturnType<typeof entry>[]) => { const found = planFocus(plan); return found && [found.state, ...found.objectives.map((objective) => objective.id)]; };
  assert.deepEqual(focus(entry("a", "completed"), entry("b", "in-progress"), entry("c", "pending")), ["now", "b"]);
  assert.deepEqual(focus(entry("a", "completed"), entry("b", "pending", ["a"]), entry("c", "pending", ["b"])), ["next", "b"]);
  assert.deepEqual(focus(entry("a", "blocked", [], "provider-declined"), entry("b", "pending", ["a"])), ["waiting", "b"]);
  assert.equal(focus(entry("a", "completed")), null);
});

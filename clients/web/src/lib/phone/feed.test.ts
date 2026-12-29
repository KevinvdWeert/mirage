import assert from "node:assert/strict";
import { test } from "node:test";
import { addOlder, applySnapshot, applyUpdate, itemsOf } from "./feed";
import type { Line, Snapshot } from "./types";

const text = (id: string, value = id): Line => ({ kind: "agent", id, text: value });
const snapshot = (ids: string[], change: Partial<Snapshot> = {}): Snapshot => ({
  items: ids.map((id) => text(id)), more: false, objectives: [], question: null, canResume: false, failure: null, running: false, runId: null, ...change,
});
const ids = ({ items }: { items: Line[] }) => items.map(({ id }) => id).join(" ");

test("older messages stay when newer ones arrive", () => {
  const first = addOlder(applySnapshot(null, snapshot(["c", "d"], { more: true })), { items: [text("a"), text("b")], more: true });
  assert.equal(ids(first), "a b c d");
  const next = applyUpdate(first, { items: [text("d", "changed"), text("e")], order: ["c", "d", "e"], more: true });
  assert.equal(ids(next), "a b c d e");
  assert.deepEqual(next.items[3], text("d", "changed"));
  assert.equal(next.more, true, "whether there is more is about the oldest message on screen");
});

test("a message that the agent takes back disappears", () => {
  const feed = applySnapshot(null, snapshot(["a", "b", "c"]));
  assert.equal(ids(applyUpdate(feed, { items: [], order: ["a", "c"], more: false })), "a c");
});

test("messages missed in between are not skipped in silence", () => {
  const feed = applySnapshot(null, snapshot(["a", "b"]));
  const next = applySnapshot(feed, snapshot(["x", "y"], { more: true }));
  assert.equal(ids(next), "x y");
  assert.equal(next.more, true);
});

test("older work that was still running is loaded again, not kept as running", () => {
  const work: Line = { kind: "tool", id: "a", tool: "bash", args: {}, status: "running" };
  const feed = addOlder(applySnapshot(null, snapshot(["b", "c"], { more: true })), { items: [work], more: false });
  const next = applySnapshot(feed, snapshot(["b", "c"], { more: true }));
  assert.deepEqual([ids(next), next.more], ["b c", true]);
});

test("progress means that the last question and failure are over", () => {
  const feed = applySnapshot(null, snapshot(["a"], { question: { id: "q", header: "", question: "?", options: [], multiSelect: false, allowOther: true }, failure: "x", canResume: true, runId: "r" }));
  const next = applyUpdate(feed, { items: [], order: ["a"], more: false });
  assert.deepEqual([next.question, next.failure, next.canResume, next.running, next.runId], [null, null, false, true, "r"]);
});

test("a page of older messages is added once", () => {
  const feed = applySnapshot(null, snapshot(["b"], { more: true }));
  const page = { items: [text("a")], more: false };
  assert.equal(ids(addOlder(addOlder(feed, page), page)), "a b");
});

test("lines become items that the workspace can draw", () => {
  const activity: Line = { kind: "tool", id: "s1", tool: "bash", args: { command: "nmap" }, status: "running" };
  const [item] = itemsOf([{ kind: "specialist", id: "w", agent: "recon", title: "Look", status: "running", steps: 4, activity }]);
  assert.deepEqual(item, { kind: "specialist", id: "w", agent: "recon", title: "Look", status: "running", brief: "", steps: [activity] });
});

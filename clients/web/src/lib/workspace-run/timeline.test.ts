import assert from "node:assert/strict";
import { test } from "node:test";
import { buildRows, currentActivity, describeTool, duration, planLayers, summarizeTools, terminalEntries } from "./timeline";
import type { Item, Objective, SpecialistItem, ToolStep } from "./types";

const tool = (id: string, name: string, args: Record<string, unknown> = {}, extra: Partial<ToolStep> = {}): ToolStep =>
  ({ kind: "tool", id, tool: name, args, status: "done", ...extra });
const specialist = (id: string, extra: Partial<SpecialistItem> = {}): SpecialistItem =>
  ({ kind: "specialist", id, agent: "recon", title: "Scan", brief: "", status: "done", steps: [], ...extra });
const objective = (id: string, blocked_by: string[] = []): Objective => ({
  id, blocked_by, title: `Title ${id}`, status: "pending", phase: "", priority: null, description: "", acceptance_criteria: [],
  mitre: [], opsec: "", opsec_notes: "", c2_tier: "", outcome: "", notes: "", owner: "", evidence: [],
});

test("consecutive work is grouped and long pauses are marked", () => {
  const items: Item[] = [
    { kind: "user", id: "u", text: "go", at: 1_000_000 },
    tool("a", "ls", {}, { at: 1_001_000 }), tool("b", "read_file"),
    specialist("s1", { at: 1_500_000 }), specialist("s2"),
    { kind: "agent", id: "x", text: "done" },
  ];
  assert.deepEqual(buildRows(items).map((row) => row.kind), ["time", "user", "tools", "time", "specialists", "agent"]);
});

test("tools read as actions on something", () => {
  assert.deepEqual(describeTool(tool("a", "read_file", { file_path: "/workspace/recon/a.txt" })), { verb: "Read", detail: "recon/a.txt" });
  assert.deepEqual(describeTool(tool("a", "update_objective", { objective_id: "o1" }), [objective("o1")]), { verb: "Update objective", detail: "Title o1" });
  assert.deepEqual(describeTool(tool("a", "brand_new_tool", {})), { verb: "Brand new tool", detail: "" });
  assert.equal(summarizeTools([tool("a", "read_file"), tool("b", "ls"), tool("c", "read_file"), tool("d", "odd_tool")]), "Read 2 files · Listed 1 folder · Odd tool");
});

test("the terminal shows only commands that really ran", () => {
  const items = [tool("a", "read_file"), tool("b", "bash", { command: "id" }, { result: "uid=0" }), specialist("s", { steps: [tool("c", "bash", { command: "nmap" })] })];
  assert.deepEqual(terminalEntries(items).map((entry) => [entry.agent, entry.command, entry.output]), [["mirage", "id", "uid=0"], ["recon", "nmap", ""]]);
});

test("activity follows the last unfinished step", () => {
  const running = specialist("s", { status: "running", steps: [tool("c", "bash", { command: "nmap -sV" }, { status: "running" })] });
  assert.equal(currentActivity([running]), "Recon: Run nmap -sV");
  assert.equal(currentActivity([tool("a", "ls")]), "Thinking");
});

test("plan layers follow dependencies and survive cycles", () => {
  assert.deepEqual(planLayers([objective("c", ["b"]), objective("a"), objective("b", ["a", "gone"])]).map((layer) => layer.map((entry) => entry.id)), [["a"], ["b"], ["c"]]);
  assert.equal(planLayers([objective("a", ["b"]), objective("b", ["a"])]).flat().length, 2);
  assert.deepEqual(planLayers([]), []);
});

test("durations are short and never negative", () => {
  assert.deepEqual([duration(0, 9_000), duration(0, 512_000), duration(0, 3_900_000), duration(5, 1), duration(undefined, 1)], ["9s", "8m 32s", "1h 5m", "", ""]);
});

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { decide, openRequests } from "./approvals";

const NOW = 1_800_000_000_000;
const request = (id: string, change: Record<string, unknown> = {}) => ({
  kind: "approval_request", request_id: id, tool_name: "bash", created_at: NOW / 1000 - 60,
  matched_rule: { timeout_seconds: 1800, default_on_timeout: "deny" }, ...change,
});

/** The files as the agent leaves them, in a folder of their own. */
function setup(t: TestContext, lines: unknown[]) {
  const dir = mkdtempSync(path.join(tmpdir(), "mirage-approvals-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, "requests"));
  writeFileSync(path.join(dir, "requests", "noctua.jsonl"), lines.map((line) => (typeof line === "string" ? line : JSON.stringify(line))).join("\n"));
  const decisions = path.join(dir, "decisions", "noctua.jsonl");
  return { dir, decisions, open: (now = NOW) => openRequests("noctua", now, dir).map(({ request_id: id }) => id) };
}

test("open requests come newest first, without broken lines", (t) => {
  const { open, dir } = setup(t, [request("a"), "{broken", { kind: "other" }, request("no-time", { matched_rule: undefined }), request("b", { created_at: NOW / 1000 - 5 })]);
  assert.deepEqual(open(), ["b", "a"]);
  assert.deepEqual(openRequests("elsewhere", NOW, dir), []);
});

test("a request ends with its time, or when the run stopped", (t) => {
  const { open } = setup(t, [request("late", { created_at: NOW / 1000 - 1800 }), request("stopped"), request("open"), { kind: "approval_closed", request_id: "stopped" }]);
  assert.deepEqual(open(), ["open"]);
});

test("a decision has the shape that the agent reads, and closes the request", (t) => {
  const { open, dir, decisions } = setup(t, [request("a")]);
  assert.equal(decide("noctua", { requestId: "a", action: "deny", note: "not now", redirectArgs: null }, NOW, dir), "ok");
  assert.deepEqual(JSON.parse(readFileSync(decisions, "utf8")), {
    kind: "approval_decision", request_id: "a", action: "deny", operator_note: "not now", redirect_args: null, decided_at: NOW / 1000,
  });
  assert.equal(statSync(decisions).mode & 0o777, 0o600);
  assert.deepEqual(open(), []);
});

test("only an open request can be decided, and only once", (t) => {
  const { dir, decisions } = setup(t, [request("a"), request("late", { created_at: 1 }), request("stopped"), { kind: "approval_closed", request_id: "stopped" }]);
  const allow = (requestId: string) => decide("noctua", { requestId, action: "allow", note: "", redirectArgs: null }, NOW, dir);
  assert.deepEqual([allow("a"), allow("a"), allow("late"), allow("stopped"), allow("unknown")], ["ok", "decided", "ended", "ended", "unknown"]);
  assert.equal(readFileSync(decisions, "utf8").trim().split("\n").length, 1);
});

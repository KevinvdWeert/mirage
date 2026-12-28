import assert from "node:assert/strict";
import { test } from "node:test";
import { agentUsage, fillDays, modelName, parseLimits, shortCount } from "./usage";

test("limits keep their meaning and damaged files give none", () => {
  const limits = parseLimits({ at: 100, limits: { "7d": { utilization: 0.1 }, "5h": { utilization: 0.42, reset: 200 }, "7d_opus": { utilization: 1.2 }, "1h": { reset: 5 } } });
  assert.deepEqual(limits?.windows.map((entry) => [entry.name, entry.used, entry.resetsAt]), [["5 hours", 0.42, 200_000], ["Week", 0.1, null], ["Week, Opus", 1.2, null]]);
  for (const value of [null, [], {}, { at: 1, limits: {} }, { at: "x", limits: { "5h": { utilization: 1 } } }]) assert.equal(parseLimits(value), null);
});

test("tokens are added per agent, whatever name the log used", () => {
  const line = (agent: string, usage: object) => JSON.stringify({ ts: 1, type: "llm.response", agent, payload: { usage } });
  const log = [
    line("decepticon", { input_tokens: 2, output_tokens: 10, input_token_details: { cache_read: 100, cache_creation: 5 } }),
    line("mirage", { input_tokens: 150, output_tokens: 20, input_token_details: { cache_read: 100 } }),
    line("recon", { output_tokens: 90 }), '{"type":"tool.call","agent":"recon"}', '{"type":"llm.response","agent":"rec',
  ].join("\n");
  assert.deepEqual(agentUsage(log), [{ agent: "recon", answers: 1, written: 90, read: 0 }, { agent: "mirage", answers: 2, written: 30, read: 257 }]);
});

test("days without work are shown as empty", () => {
  const days = fillDays([{ day: "2026-12-31", answers: 1, written: 5, read: 0 }], 3, new Date(2027, 0, 1, 12));
  assert.deepEqual(days.map((day) => [day.day, day.written]), [["2026-12-30", 0], ["2026-12-31", 5], ["2027-01-01", 0]]);
});

test("numbers and models are readable", () => {
  assert.deepEqual([999, 1000, 9960, 466_736, 999_600, 20_600_000].map(shortCount), ["999", "1k", "10k", "467k", "1M", "21M"]);
  assert.deepEqual(["auth/claude-opus-4-8", "auth/claude-sonnet-5", "openai/gpt-x"].map(modelName), ["Claude Opus 4.8", "Claude Sonnet 5", "gpt-x"]);
});

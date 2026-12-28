import assert from "node:assert/strict";
import { test } from "node:test";
import { engagementTimes, wholeHours } from "./engagement-times";

const MINUTE = 60_000;
const start = Date.parse("2026-12-28T10:00:00Z");
const at = (minutes: number) => start + minutes * MINUTE;
const iso = (minutes: number) => new Date(at(minutes)).toISOString();
const every = (from: number, to: number) => Array.from({ length: Math.floor((to - from) / 5) + 1 }, (_, index) => at(from + index * 5));

test("time counts while the agents work, not while a run is stopped", () => {
  const plan = { work_periods: { a: [{ from: iso(0), to: iso(300) }] } };
  // Worked for an hour, stopped for three, then worked another hour.
  const times = engagementTimes(plan, [...every(0, 60), ...every(240, 300)], at(600));
  assert.equal(times.objectives.a, 120 * MINUTE);
  assert.equal(times.lastActivity, at(300));
});

test("work that is taken up again adds up, and parallel work counts once in the total", () => {
  const plan = { work_periods: { a: [{ from: iso(0), to: iso(20) }, { from: iso(40), to: iso(60) }], b: [{ from: iso(10), to: iso(50) }] } };
  const times = engagementTimes(plan, every(0, 60), at(60));
  assert.deepEqual(times.objectives, { a: 40 * MINUTE, b: 40 * MINUTE });
  assert.equal(times.total, 60 * MINUTE);
});

test("work in progress counts up to now, or up to the moment it went quiet", () => {
  const plan = { work_periods: { a: [{ from: iso(0), to: null }] } };
  assert.equal(engagementTimes(plan, every(0, 60), at(70)).objectives.a, 70 * MINUTE);
  assert.equal(engagementTimes(plan, every(0, 60), at(600)).objectives.a, 60 * MINUTE);
});

test("plans without recorded times give none", () => {
  for (const plan of [undefined, {}, { work_periods: "x" }, { work_periods: { a: [null, { from: "x", to: null }] } }]) {
    assert.deepEqual(engagementTimes(plan, [], at(0)), { objectives: {}, total: 0, lastActivity: null });
  }
});

test("reports round to whole hours", () => {
  assert.deepEqual([12, 40, 89, 90, 200].map((minutes) => wholeHours(minutes * MINUTE)), ["Less than 1 hour", "1 hour", "1 hour", "2 hours", "3 hours"]);
});

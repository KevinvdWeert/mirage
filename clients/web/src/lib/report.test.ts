import assert from "node:assert/strict";
import { test } from "node:test";
import { reportOf } from "./report";

const now = new Date("2026-12-28T16:47:31Z");
const finding = (id: string, severity: string, status: string) => ({ id, content: `---\ntitle: "Title ${id}"\nseverity: ${severity}\nverification_status: ${status}\n---\n\n# Draft heading\n\n## Summary\nText` });
const documents = {
  planDocs: {
    opplan: {
      objectives: [
        { id: "report", title: "Report", status: "pending", blocked_by: ["scan"] },
        { id: "scan", title: "Scan", status: "completed", blocked_by: [] },
        { id: "login", title: "Login", status: "blocked", outcome: "provider-declined", blocked_by: ["scan"] },
      ],
      work_periods: { scan: [{ from: "2026-12-28T10:03:12Z", to: "2026-12-28T10:50:00Z" }] },
    },
    roe: { machine_enforcement: { in_scope: ["a.test"], out_of_scope: [], authorized_windows: [{ start: "2026-12-28T00:00:00Z", end: "2027-01-04T00:00:00Z" }] } },
  },
  findings: [finding("one", "low", "verified"), finding("two", "high", "unverified")],
};
const activity = [10, 20, 30, 40].map((minute) => Date.parse(`2026-12-28T10:${minute}:00Z`));

test("the report follows the work, worst finding first", () => {
  const report = reportOf(documents, activity, now);
  assert.deepEqual(report.objectives.map((objective) => objective.title), ["Scan", "Report", "Login"]);
  assert.deepEqual(report.findings.map((entry) => entry.title), ["Title two", "Title one"]);
  assert.doesNotMatch(report.findings[0].body, /Draft heading/);
  assert.deepEqual(report.declined, ["Login"]);
  assert.equal(report.summary, "The assessment recorded 2 findings: 1 high, 1 low. Completed objectives: 1 of 3.");
  assert.deepEqual(report.notes, ["This is an interim report: 1 objective is still open.", "1 of the findings has not been verified."]);
});

test("every time in the report is a whole hour", () => {
  const report = reportOf(documents, activity, now);
  assert.deepEqual(report.objectives.map((objective) => objective.time), ["1 hour", "", "Not recorded"]);
  assert.equal(report.total, "1 hour");
  assert.equal(report.window, "28 December 2026 to 4 January 2027");
  assert.doesNotMatch(JSON.stringify(report), /\d:\d\d|minute|\dm\b/);
});

test("an empty engagement still gives a report", () => {
  const report = reportOf({ planDocs: {}, findings: [] }, [], now);
  assert.equal(report.summary, "The assessment recorded no findings.");
  assert.deepEqual([report.total, report.notes, report.objectives], ["", [], []]);
});

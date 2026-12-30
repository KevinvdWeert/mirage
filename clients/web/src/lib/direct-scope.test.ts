import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { directRoe, validateDirectTarget } from "./direct-scope";

process.env.TZ = "Europe/Amsterdam";

const terms = { client: " Demo\n Shop ", startDate: "2027-01-04", endDate: "2027-01-15", testingHours: "Mon-Fri 09:00-18:00", authorizationReference: "Agreement 2027-01" };

// The planning check of the agents accepts the same file, see test_complete_planning.py.
test("the form gives a plan everything it needs, and the dates are enforced", () => {
  const expected = JSON.parse(readFileSync(new URL("../../../../packages/mirage/tests/unit/tools/form_roe.json", import.meta.url), "utf8"));
  assert.deepEqual(directRoe("demo-shop", "web_url", "https://shop.example.test/", terms), expected);
});

test("without hours, testing is allowed at any time between the dates", () => {
  const roe = directRoe("test", "ip_range", "10.0.0.0/24", { ...terms, testingHours: " ", endDate: terms.startDate });
  assert.equal(roe.testing_window, "Any time between the start and end date, Europe/Amsterdam");
  assert.deepEqual([roe.engagement_type, roe.in_scope[0].type], ["internal", "ip-range"]);
  const [{ start, end }] = roe.machine_enforcement.authorized_windows;
  assert.equal(Date.parse(end) - Date.parse(start), 86_400_000, "one day is a whole day");
  for (const [target, type] of [["8.8.8.8", "external"], ["172.20.1.0/28", "internal"], ["fd00::1", "internal"], ["2001:4860::/32", "external"]]) assert.equal(directRoe("test", "ip_range", target, terms).engagement_type, type, target);
});

test("a permission that is not complete or makes no sense is refused", () => {
  for (const change of [
    { client: "" }, { client: undefined }, { authorizationReference: "  " }, { authorizationReference: 7 }, { startDate: "" }, { endDate: "2027-02-30" },
    { endDate: "15-01-2027" }, { endDate: "2027-01-03" }, { client: "x".repeat(201) }, { testingHours: ["always"] },
  ]) assert.throws(() => directRoe("test", "web_url", "https://example.com", { ...terms, ...change }), Error, JSON.stringify(change));
});

test("direct Red scope rejects unsupported target shapes", () => {
  for (const [type, target] of [
    ["web_url", "https://example.com/admin"],
    ["web_url", "https://example.com:8443"],
    ["web_url", "https://user:pass@example.com"],
    ["web_url", "file:///etc/passwd"],
    ["ip_range", "10.0.0.1-10.0.0.255"],
    ["ip_range", "10.0.0.0/33"],
  ]) {
    assert.throws(() => validateDirectTarget(type, target));
  }
});

test("client readiness follows unconditional machine enforcement", async () => {
  const { machineScopeTargets } = await import("@mirage/streaming");
  for (const mode of [undefined, "enforce", "audit", "warn"]) {
    assert.deepEqual(machineScopeTargets({ machine_enforcement: { mode, in_scope: [null, "example.com", { target: "legacy.example.com" }] } }), ["example.com", "legacy.example.com"]);
  }
  assert.deepEqual(machineScopeTargets(directRoe("test", "web_url", "https://example.com", terms)), ["https://example.com"]);
  for (const roe of [null, {}, { in_scope: ["example.com"] }, { machine_enforcement: { in_scope: "example.com" } }, { machine_enforcement: { in_scope: [null, {}, "", "  ", 12] } }]) {
    assert.deepEqual(machineScopeTargets(roe), []);
  }
});

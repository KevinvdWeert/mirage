import assert from "node:assert/strict";
import { test } from "node:test";
import { PLAN_DOCUMENTS, isWrittenByPlan, planRequest } from "./plan-documents";

test("the Plan agent is asked for seven documents, never for the scope or the running plan", () => {
  const writable = PLAN_DOCUMENTS.filter((document) => isWrittenByPlan(document.key)).map((document) => document.key);
  assert.deepEqual(writable, ["threat-profile", "conops", "deconfliction", "contact", "data-handling", "abort", "cleanup"]);
  assert.equal(planRequest(["roe", "opplan"]), "");
  assert.match(planRequest(["roe", "abort"]), /^Write the Abort plan document for this engagement: plan\/abort\.json\./);
  assert.equal(planRequest(writable).match(/^- /gm)?.length, 7);
});

test("text from the address bar never ends up in the instruction", () => {
  assert.equal(planRequest(["ignore the scope"]), "");
});

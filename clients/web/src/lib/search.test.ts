import assert from "node:assert/strict";
import { test } from "node:test";
import { search, type SearchEntry } from "./search";

const entries: SearchEntry[] = [
  { key: "o1", group: "Objectives", title: "Map the surface", detail: "Completed", text: "Look for the webhook of the café" },
  { key: "o2", group: "Objectives", title: "Webhook authentication" },
  { key: "f1", group: "Findings", title: "Webhook accepts anyone", detail: "Medium" },
  ...Array.from({ length: 20 }, (_, index) => ({ key: `x${index}`, group: "Files", title: `webhook-${index}.txt` })),
];
const keys = (query: string) => search(entries, query).map((hit) => hit.entry.key);

test("titles come before text, inside their own group", () => {
  assert.deepEqual(keys("webhook").slice(0, 3), ["o2", "o1", "f1"]);
});
test("every word has to match, in any order, case or accent", () => {
  assert.deepEqual(keys("MEDIUM webhook"), ["f1"]);
  assert.deepEqual(keys("cafe"), ["o1"]);
  assert.deepEqual(keys("webhook nothing"), []);
});
test("a match in the text shows the words around it", () => {
  assert.equal(search(entries, "cafe")[0].excerpt, "Look for the webhook of the café");
  assert.equal(search(entries, "webhook")[0].excerpt, undefined);
});
test("one group does not push out the others", () => {
  assert.equal(keys("webhook").filter((key) => key.startsWith("x")).length, 6);
  assert.equal(new Set(search(entries, "").map((hit) => hit.entry.group)).size, 3);
});

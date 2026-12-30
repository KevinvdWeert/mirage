import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReactNode } from "react";
import { Waiting } from "./waiting";

const message = { id: "w1", conversation: "c", text: "Check the login too", at: 1, problem: null };
/** The words in it. The icons load a React of their own here, so nothing is rendered. */
function words(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(words).join("\n");
  if (typeof node !== "object" || node === null || !("props" in node)) return "";
  const { children, ...props } = node.props as { children?: ReactNode; "aria-label"?: string };
  return `${props["aria-label"] ?? ""}\n${words(children)}`;
}
const show = (messages: Array<Omit<typeof message, "problem"> & { problem: string | null }>) => words(Waiting({ messages, busy: false, onChange: () => {}, onDelete: () => {} }));

test("a waiting message says when it goes out, and can be changed or deleted", () => {
  const shown = show([message]);
  assert.match(shown, /Check the login too/);
  assert.match(shown, /Waiting\. Sent when the run ends\./);
  assert.match(shown, /Change this message/);
  assert.match(shown, /Delete this message/);
});

test("one that will not go out by itself says why", () => {
  const shown = show([{ ...message, problem: "Not sent, because the run stopped by an error." }]);
  assert.match(shown, /Not sent, because the run stopped by an error\./);
  assert.doesNotMatch(shown, /Sent when the run ends/);
});

test("without waiting messages there is nothing", () => {
  assert.equal(show([]), "");
});

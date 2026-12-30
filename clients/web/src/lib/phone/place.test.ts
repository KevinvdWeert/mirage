import assert from "node:assert/strict";
import { test } from "node:test";
import { firstConversation, formatPlace, parsePlace } from "./place";
import type { ConversationSummary } from "@/lib/workspace-run/types";

test("a place survives a round trip through the address", () => {
  for (const place of [
    { engagement: "e1", conversation: "11111111-1111-4111-8111-111111111111", tab: "chat", open: null },
    { engagement: "e1", conversation: null, tab: "plan", open: { kind: "objective", id: "O/1 &x" } },
    { engagement: "e1", conversation: null, tab: "home", open: null },
    { engagement: null, conversation: null, tab: "findings", open: { kind: "menu", id: "" } },
  ] as const) assert.deepEqual(parsePlace(formatPlace(place)), place);
});

test("an address that makes no sense opens the start", () => {
  const start = { engagement: null, conversation: null, tab: "home", open: null };
  for (const hash of ["", "#", "#%", "#tab=x&open=file:a", "#e=../api&c=../x", "#open=finding"]) assert.deepEqual(parsePlace(hash), start, hash);
});

test("a notification names a conversation, and opens the chat", () => {
  assert.equal(parsePlace("#e=e1&c=11111111-1111-4111-8111-111111111111").tab, "chat");
  assert.equal(parsePlace("#e=e1&c=11111111-1111-4111-8111-111111111111&tab=home").tab, "home");
});

test("the conversation that needs attention opens first", () => {
  const entry = (id: string, status: string) => ({ id, status }) as ConversationSummary;
  assert.equal(firstConversation([entry("a", "idle"), entry("b", "interrupted"), entry("c", "busy")]), "c");
  assert.equal(firstConversation([entry("a", "idle"), entry("b", "interrupted")]), "a", "an old question does not hide newer work");
  assert.equal(firstConversation([]), null);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import type { Delivery, Subscription } from "../src/push.ts";
import { Watch } from "../src/watch.ts";
import { MINUTE } from "./helpers.ts";
import { subscription } from "./phone-keys.ts";
import { setup } from "./setup.ts";
import { APPROVAL, approval, BLUE_THREAD, QUESTION, RUN, SECRET, THREAD } from "./stand-in.ts";

const HOUR = 60 * MINUTE;
type News = { kind: string; engagement: string; conversation?: string; tag: string };

/** One phone with notifications, a run that is busy, and a clock. */
async function watched(t: TestContext, options: Parameters<typeof setup>[1] = {}) {
  const base = await setup(t, options);
  const { workspace, store, phone, now, dir } = base;
  workspace.approvals = [];
  store.setPush(phone.id, subscription().subscription);
  const sent: Array<News & { to: Subscription; ttl: number; topic: string }> = [];
  const state = { delivery: "sent" as Delivery };
  const push = { send: async (to: Subscription, message: object, { ttl, topic }: { ttl: number; topic: string }) => { sent.push({ ...(message as News), to, ttl, topic }); return state.delivery; } };
  const make = () => new Watch({ store, workspace: base.client, push, now, file: path.join(dir, "events.json") });
  const [thread, other] = workspace.status.conversations as [typeof workspace.status.conversations[0], typeof workspace.status.conversations[0]];
  let run = 1;
  /** The run ends in this way. */
  const end = (change: Partial<typeof workspace.conversation> = {}, status = "success") => {
    const at = new Date(now()).toISOString();
    Object.assign(workspace.conversation, { running: false, runId: null, lastRun: { id: `${RUN.slice(0, -1)}${run}`, status, endedAt: at }, ...change });
    Object.assign(thread, { status: change.question ? "interrupted" : "idle", updatedAt: at });
  };
  const start = () => {
    run += 1;
    const id = `${RUN.slice(0, -1)}${run}`;
    Object.assign(workspace.conversation, { running: true, runId: id, lastRun: { id, status: "running", endedAt: null }, question: null, failure: null, canResume: false });
    thread.status = "busy";
  };
  const later = (ms: number) => { now.at += ms; };
  return { ...base, make, watch: make(), sent, state, end, start, thread, other, later, kinds: () => sent.map(({ kind }) => kind) };
}

test("each end of a run gives its own notification, once", async (t) => {
  const { watch, end, start, kinds, later, sent, phone, store } = await watched(t);
  await watch.look();
  assert.deepEqual(kinds(), [], "a run that is busy is no news");
  end();
  await watch.look(); await watch.look();
  assert.deepEqual(kinds(), ["finished"]);
  assert.deepEqual([sent[0]!.engagement, sent[0]!.conversation], ["e1", THREAD]);
  assert.deepEqual(sent[0]!.to, store.devices().find(({ id }) => id === phone.id)!.push);

  start(); await watch.look();
  later(MINUTE); end({ failure: "The run stopped because of the model.", canResume: true }, "error"); await watch.look(); await watch.look();
  assert.deepEqual(kinds(), ["finished", "failed"]);

  start(); await watch.look();
  later(MINUTE); end({ question: QUESTION, canResume: false }, "interrupted"); await watch.look(); await watch.look();
  assert.deepEqual(kinds(), ["finished", "failed", "question"]);
});

test("a run that stops without an explanation counts as failed, and one that somebody stopped is no news", async (t) => {
  const { watch, end, start, kinds, later } = await watched(t);
  end({ canResume: true }, "error"); await watch.look();
  start(); later(MINUTE); end({}, "timeout"); await watch.look();
  assert.deepEqual(kinds(), ["failed", "failed"]);
  start(); later(MINUTE); end({ canResume: true }, "interrupted"); await watch.look();
  start(); later(MINUTE); end({ canResume: false }, "interrupted"); await watch.look();
  assert.deepEqual(kinds(), ["failed", "failed"]);
});

test("a short run between two looks is not missed", async (t) => {
  const { watch, end, start, kinds, later } = await watched(t);
  end(); await watch.look();
  later(5000); start(); later(2000); end(); await watch.look();
  assert.deepEqual(kinds(), ["finished", "finished"]);
});

test("an approval is told once, as long as it can be answered", async (t) => {
  const { watch, workspace, kinds, sent, later, now } = await watched(t);
  workspace.approvals = [approval({ created_at: now() / 1000 })];
  await watch.look(); await watch.look();
  assert.deepEqual(kinds(), ["approval"]);
  assert.ok(sent[0]!.ttl > 200 && sent[0]!.ttl <= 300, "the push service forgets it when it is too late");
  assert.equal(sent[0]!.conversation, undefined);
  workspace.approvals = [approval({ created_at: now() / 1000 }), approval({ created_at: now() / 1000, request_id: APPROVAL.replace(/4$/, "5") })];
  await watch.look();
  assert.deepEqual(kinds(), ["approval", "approval"]);
  later(HOUR); await watch.look();
  assert.equal(sent.length, 2);
});

test("a restart of the gateway repeats nothing and misses nothing", async (t) => {
  const { make, watch, end, workspace, kinds, now, later, start } = await watched(t);
  await watch.look();
  workspace.approvals = [approval({ created_at: now() / 1000 })];
  await watch.look();
  await make().look();
  assert.deepEqual(kinds(), ["approval"]);
  end({ question: QUESTION }, "interrupted");
  await make().look();
  await make().look();
  assert.deepEqual(kinds(), ["approval", "question"], "it ended while the gateway was off");
  start(); later(MINUTE); end();
  later(2 * HOUR); workspace.approvals = [];
  await make().look();
  assert.deepEqual(kinds(), ["approval", "question"], "old news is no news");
});

test("a conversation that is read while its end is still being saved is read again", async (t) => {
  const { watch, end, kinds, later } = await watched(t);
  end({ canResume: true }); await watch.look();
  assert.deepEqual(kinds(), []);
  later(1000); end({ canResume: false }); await watch.look();
  assert.deepEqual(kinds(), ["finished"]);
});

test("another change in a conversation is not a new event", async (t) => {
  const { watch, end, thread, kinds, later, now } = await watched(t);
  end(); await watch.look();
  later(MINUTE); thread.updatedAt = new Date(now()).toISOString(); await watch.look();
  assert.deepEqual(kinds(), ["finished"]);
});

test("a notification that did not leave the computer follows later, for an hour", async (t) => {
  const { watch, make, end, state, sent, later, start } = await watched(t);
  end(); state.delivery = "later";
  await watch.look(); await watch.look();
  assert.equal(sent.length, 2, "tried again");
  state.delivery = "sent";
  const next = make(); await next.look(); await next.look();
  assert.equal(sent.length, 3, "also after a restart, and then it is done");
  start(); later(MINUTE); end(); state.delivery = "later"; await next.look();
  later(2 * HOUR); sent.length = 0; state.delivery = "sent"; await next.look();
  assert.deepEqual(sent, []);
});

test("a phone that no longer listens is forgotten, and a removed one gets nothing", async (t) => {
  const { watch, end, start, state, store, phone, sent, later, gateway } = await watched(t);
  const second = store.add("Tablet", "y");
  store.setPush(second.id, subscription("https://web.push.apple.com/second").subscription);
  end(); await watch.look();
  assert.equal(sent.length, 2, "every phone is told");
  gateway.remove(second.id); start(); later(MINUTE); end(); state.delivery = "gone"; await watch.look();
  assert.equal(sent.length, 3);
  assert.equal(store.devices().find(({ id }) => id === phone.id)!.push, undefined);
  start(); later(MINUTE); end(); await watch.look();
  assert.equal(sent.length, 3);
});

test("neither the notification nor the file about it names anything", async (t) => {
  const { watch, end, workspace, sent, dir, now } = await watched(t);
  workspace.approvals = [approval({ created_at: now() / 1000 })];
  await watch.look(); end({ question: QUESTION }, "interrupted"); await watch.look();
  assert.equal(sent.length, 2);
  for (const { to: _, ...news } of sent) assert.deepEqual(Object.keys(news).filter((key) => !["kind", "engagement", "conversation", "tag", "ttl", "topic"].includes(key)), []);
  for (const { topic } of sent) assert.match(topic, /^[\w-]{1,32}$/);
  const all = JSON.stringify(sent) + readFileSync(path.join(dir, "events.json"), "utf8");
  for (const word of ["noctua", "Which host", "sliver", "C2", "First", SECRET]) assert.ok(!all.includes(word), word);
});

test("it says whether a run needs the computer", async (t) => {
  const { watch, end, start, later } = await watched(t);
  assert.equal((await watch.look()).active, true);
  end(); assert.equal((await watch.look()).active, false);
  start(); later(MINUTE); end({ question: QUESTION }, "interrupted");
  assert.equal((await watch.look()).active, true, "the operator still has to answer");
  later(9 * HOUR);
  assert.equal((await watch.look()).active, false, "but not for ever");
});

test("a workspace that does not answer changes nothing for ten minutes", async (t) => {
  const { watch, workspace, later } = await watched(t);
  await watch.look();
  const { status } = workspace;
  workspace.status = null as never;
  assert.deepEqual(await watch.look(), { active: true, on: true });
  later(11 * MINUTE);
  assert.deepEqual(await watch.look(), { active: false, on: true });
  workspace.status = status;
  assert.deepEqual(await watch.look(), { active: true, on: true });
  const off = await watched(t, { workspaceOff: true });
  assert.deepEqual(await off.watch.look(), { active: false, on: false });
});

test("only the engagement that the agents work on is read, and only what changed", async (t) => {
  const { watch, workspace, end, other } = await watched(t);
  end(); await watch.look();
  workspace.seen.length = 0;
  await watch.look();
  assert.deepEqual(workspace.seen.map(({ url }) => url).sort(), ["/api/engagements", "/api/engagements/e1/approvals", "/api/engagements/e1/conversations"]);
  assert.ok(workspace.seen.every(({ method }) => method === "GET"));
  assert.equal(other.id, BLUE_THREAD);
  workspace.status.activeEngagement = null; workspace.status.blocked = "The backend is off.";
  workspace.seen.length = 0;
  await watch.look();
  assert.ok(!workspace.seen.some(({ url }) => url.endsWith("/approvals")), "nothing can run");
});

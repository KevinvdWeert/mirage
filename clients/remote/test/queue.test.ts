import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { Queue } from "../src/queue.ts";
import { DAY, MINUTE } from "./helpers.ts";
import { setup, uuid } from "./setup.ts";
import { QUESTION, RUN, SECRET, THREAD } from "./stand-in.ts";

const ENGAGEMENT = "/m/api/engagements/e1";
const WAITING = `${ENGAGEMENT}/conversations/${THREAD}/waiting`;
interface Entry { id: string; conversation: string; text: string; at: number; problem: string | null }

async function queued(t: TestContext, options: Parameters<typeof setup>[1] = {}) {
  const base = await setup(t, options);
  const { workspace, send, store, client, now, dir } = base;
  const add = (text: string, id = uuid()) => send("POST", WAITING, { id, text });
  const list = async () => (await send("GET", ENGAGEMENT)).json.waiting as Entry[];
  const end = (change: Partial<typeof workspace.conversation> = {}, status = "success") => {
    Object.assign(workspace.conversation, { running: false, runId: null, lastRun: { id: RUN, status, endedAt: new Date(now()).toISOString() }, ...change });
    workspace.status.conversations[0]!.status = change.question ? "interrupted" : "idle";
  };
  /** The gateway starts again. */
  const again = () => new Queue({ store, workspace: client, file: path.join(dir, "queue.json"), now });
  const sent = () => workspace.writes().map(({ url, body }) => [url, body]);
  return { ...base, add, list, end, again, sent };
}
const run = (value: string) => ["/api/engagements/e1/runs", { threadId: THREAD, mode: "red", action: "message", value }];

test("a message waits while the agent works and goes out once when the run ends", async (t) => {
  const { add, list, end, queue, sent, store, dir } = await queued(t);
  const id = uuid();
  assert.deepEqual((await add("Check the login too", id)).json, { ok: true });
  assert.equal(await queue.flush(), false);
  assert.deepEqual(sent(), []);
  assert.deepEqual((await list()).map(({ id, conversation, text, problem }) => ({ id, conversation, text, problem })), [{ id, conversation: THREAD, text: "Check the login too", problem: null }]);
  end();
  assert.equal(await queue.flush(), true);
  assert.equal(await queue.flush(), false);
  assert.deepEqual(sent(), [run("Check the login too")]);
  assert.deepEqual(await list(), []);
  assert.deepEqual(store.readLog().map(({ phone, action }) => [phone, action]), [["Pixel", "queue instruction"], ["Pixel", "send queued instruction"]]);
  assert.equal(statSync(path.join(dir, "queue.json")).mode & 0o777, 0o600);
  assert.equal(readFileSync(path.join(dir, "queue.json"), "utf8").includes("login"), false, "what was sent is not kept");
});

test("several messages go out together, in the order in which they were written", async (t) => {
  const { add, end, queue, sent } = await queued(t);
  await add("First"); await add("Second");
  end();
  await queue.flush();
  assert.deepEqual(sent(), [run("First\n\nSecond")]);
});

test("a repeated request does not put it in line twice", async (t) => {
  const { add, list } = await queued(t);
  const id = uuid();
  await Promise.all([add("Once", id), add("Once", id)]);
  await add("Once", id);
  assert.equal((await list()).length, 1);
});

test("once the run goes on, the error no longer counts", async (t) => {
  const { add, list, end, queue, workspace } = await queued(t);
  await add("Go on");
  end({ failure: "The model has no usage left.", canResume: true }, "error");
  await queue.flush();
  workspace.status.conversations[0]!.status = "busy";
  await queue.flush();
  assert.equal((await list())[0]!.problem, null);
});

test("an answer of the workspace that makes no sense stops nothing else", async (t) => {
  const { add, queue, workspace, list } = await queued(t);
  await add("Go on");
  workspace.status.conversations[0]!.status = "idle";
  workspace.conversation = {} as typeof workspace.conversation;
  assert.equal(await queue.flush(), false);
  assert.equal((await list()).length, 1);
});

test("a stopped run lets the message through, an open question and an error do not", async (t) => {
  const { add, list, end, queue, sent, workspace } = await queued(t);
  await add("Go on");
  end({ question: QUESTION }, "interrupted");
  assert.equal(await queue.flush(), false);
  end({ question: null, failure: "The model has no usage left.", canResume: true }, "error");
  assert.equal(await queue.flush(), false);
  assert.match((await list())[0]!.problem!, /stopped by an error/);
  assert.deepEqual(sent(), []);
  end({ failure: null, canResume: true }, "interrupted");
  assert.equal(await queue.flush(), true);
  assert.equal(workspace.writes().length, 1);
});

test("a message can be taken back until it is sent", async (t) => {
  const { add, list, end, queue, send, sent } = await queued(t);
  const first = uuid(), second = uuid();
  await add("First", first); await add("Second", second);
  const back = (waiting: unknown) => send("POST", `${WAITING}/back`, { id: uuid(), waiting });
  assert.equal((await back(first)).status, 200);
  assert.deepEqual((await list()).map(({ id }) => id), [second]);
  end();
  await queue.flush();
  assert.deepEqual(sent(), [run("Second")]);
  const late = await back(second);
  assert.deepEqual([late.status, late.json.error], [409, "This message was already sent or deleted."]);
  assert.equal((await back("x")).status, 400);
});

test("while the workspace is off or refuses for now, the message keeps waiting", async (t) => {
  const { add, list, end, queue, workspace } = await queued(t);
  await add("Go on");
  end();
  workspace.write = (response) => { response.writeHead(409, { "content-type": "application/json" }); response.end(JSON.stringify({ error: "The agent is still working.", secret: SECRET })); };
  assert.equal(await queue.flush(), false);
  assert.equal((await list())[0]!.problem, null);
  workspace.write = null;
  assert.equal(await queue.flush(), true);
});

test("a message without a certain answer is never sent twice, also after a restart", async (t) => {
  const { add, list, end, queue, again, workspace } = await queued(t);
  await add("Go on");
  end();
  workspace.write = (response) => response.destroy();
  assert.equal(await queue.flush(), false);
  workspace.write = null;
  assert.equal(await queue.flush(), false);
  assert.equal(await again().flush(), false);
  assert.equal(workspace.writes().length, 1);
  assert.match((await list())[0]!.problem!, /not certain/);
});

test("a gateway that stopped halfway through sending does not send again", async (t) => {
  const { add, end, queue, again, workspace } = await queued(t);
  await add("Go on");
  end();
  let halfway!: Queue;
  workspace.write = (response) => { halfway = again(); response.writeHead(201, { "content-type": "application/json" }); response.end("{}"); };
  await queue.flush();
  workspace.write = null;
  assert.equal(await halfway.flush(), false);
  assert.match(halfway.list("e1")[0]!.problem!, /not certain/);
  assert.equal(workspace.writes().length, 1);
});

test("waiting messages survive a restart, but not the removal of their phone", async (t) => {
  const { add, end, again, gateway, phone, workspace, dir } = await queued(t);
  await add("Secret plan");
  assert.equal(again().list("e1").length, 1);
  gateway.remove(phone.id);
  end();
  const next = again();
  assert.equal(await next.flush(), false);
  assert.deepEqual(next.list("e1"), []);
  assert.deepEqual(workspace.writes(), []);
  assert.equal(readFileSync(path.join(dir, "queue.json"), "utf8").includes("Secret"), false);
});

test("a message that waited for more than a day is not sent by surprise", async (t) => {
  const { add, list, end, queue, now, workspace } = await queued(t);
  await add("Go on");
  now.at += DAY + MINUTE;
  end();
  assert.equal(await queue.flush(), false);
  assert.match((await list())[0]!.problem!, /more than a day/);
  assert.deepEqual(workspace.writes(), []);
});

test("the queue refuses what a normal message refuses, and does not grow without end", async (t) => {
  const { add, list, send } = await queued(t);
  for (const body of [{ id: uuid(), text: " " }, { id: uuid() }, { id: uuid(), text: "x".repeat(20_001) }, { id: uuid(), text: "Go", mode: "red" }, { text: "Go" }]) {
    assert.equal((await send("POST", WAITING, body)).status, 400);
  }
  assert.equal((await send("POST", WAITING.replace(THREAD, uuid()), { id: uuid(), text: "Go" })).status, 404);
  assert.equal((await add("x".repeat(15_000))).status, 200);
  assert.equal((await add("x".repeat(15_000))).status, 409, "together they are too long for one instruction");
  for (let index = 0; index < 9; index++) assert.equal((await add("Go")).status, 200);
  assert.equal((await add("Go")).status, 409);
  assert.equal((await list()).length, 10);
});

test("a phone sees only the fields that it needs", async (t) => {
  const { add, list } = await queued(t);
  await add("Go");
  assert.deepEqual(Object.keys((await list())[0]!).sort(), ["at", "conversation", "id", "problem", "text"]);
});

import assert from "node:assert/strict";
import { request } from "node:http";
import { test, type TestContext } from "node:test";
import { HOST, setup } from "./setup.ts";
import { approval, APPROVAL, OUTPUT, QUESTION, RUN, SECRET, THREAD } from "./stand-in.ts";

const CONVERSATION = `/m/api/engagements/e1/conversations/${THREAD}`;
type Items = Array<Record<string, unknown> & { id: string }>;

test("a paired phone reads everything it may, without fields it does not need", async (t) => {
  const { send, workspace } = await setup(t);
  const read = async (url: string) => {
    const answer = await send("GET", url);
    assert.equal(answer.status, 200, `${url}: ${answer.text}`);
    assert.equal(answer.text.includes(SECRET), false, `${url} leaks`);
    assert.equal(answer.headers["cache-control"], "no-store");
    return answer.json;
  };
  assert.deepEqual(await read("/m/api/engagements"), { engagements: [{ id: "e1", name: "noctua", status: "running", target: "https://noctua.test", updatedAt: "2026-12-29T00:00:00Z" }] });
  const status = await read("/m/api/engagements/e1");
  assert.deepEqual((status.conversations as Items).map(({ id, mode }) => [id, mode])[0], [THREAD, "red"]);
  assert.equal(status.activeEngagement, "noctua");
  assert.deepEqual(((await read("/m/api/engagements/e1/plan")).objectives as Items).map(({ title }) => title), ["Look around"]);
  assert.deepEqual(((await read("/m/api/engagements/e1/findings")).findings as Items).map(({ title, severity, discoveredAt }) => [title, severity, discoveredAt]), [["Open door", "high", "2026-12-29T00:00:00Z"]]);
  const usage = await read("/m/api/usage");
  assert.deepEqual(usage.engagements, [{ id: "e1", name: "noctua", answers: 1, written: 2, read: 3 }]);
  assert.deepEqual(new Set(workspace.seen.map(({ method }) => method)), new Set(["GET"]));
});

test("a conversation starts with its latest messages, and older ones follow on request", async (t) => {
  const { send } = await setup(t);
  const latest = (await send("GET", CONVERSATION)).json;
  const items = latest.items as Items;
  assert.equal(items.length, 30);
  assert.equal(items.at(-1)?.id, "work-1");
  assert.equal(latest.more, true);
  assert.equal(latest.runId, RUN);
  const older = (await send("GET", `${CONVERSATION}?before=${items[0]!.id}`)).json;
  assert.deepEqual([(older.items as Items).length, (older.items as Items).at(-1)?.id, older.more], [30, "text-71", true]);
  const oldest = (await send("GET", `${CONVERSATION}?before=text-3`)).json;
  assert.deepEqual([(oldest.items as Items).map(({ id }) => id), oldest.more], [["text-0", "text-1", "text-2"], false]);
  assert.equal((await send("GET", `${CONVERSATION}?before=gone`)).status, 404);
});

test("a tool step is one line, and its output follows only on request", async (t) => {
  const { send } = await setup(t);
  const page = await send("GET", CONVERSATION);
  assert.equal(page.text.includes(OUTPUT), false);
  assert.equal(page.text.includes("second line"), false);
  const step = (page.json.items as Items).find(({ id }) => id === "tool-1");
  assert.deepEqual(step, { kind: "tool", id: "tool-1", at: 5, tool: "bash", status: "done", args: { command: "id tool-1" }, hasOutput: true });
  const details = await send("GET", `${CONVERSATION}/step?id=tool-1`);
  assert.equal(details.json.result, OUTPUT);
  assert.equal((await send("GET", `${CONVERSATION}/step?id=work-1-tool`)).json.result, OUTPUT, "a step of a specialist");
  const work = (await send("GET", `${CONVERSATION}/step?id=work-1`)).json;
  assert.equal(work.brief, "Look around the target");
  assert.equal(JSON.stringify(work.steps).includes(OUTPUT), false);
  assert.equal((await send("GET", `${CONVERSATION}/step?id=nope`)).status, 404);
  assert.equal((await send("GET", `${CONVERSATION}/step`)).status, 404);
});

test("a specialist shows its running step, or the last thing it did", async (t) => {
  const { send, workspace } = await setup(t);
  const work = workspace.conversation.items.at(-1)! as { steps: Array<Record<string, unknown>> };
  const activity = async () => ((await send("GET", CONVERSATION)).json.items as Items).at(-1)!.activity as Record<string, unknown>;
  assert.deepEqual([(await activity()).id, (await activity()).status], ["work-1-tool", "done"]);
  work.steps.unshift({ kind: "tool", id: "busy", tool: "bash", args: { command: "nmap" }, status: "running" });
  assert.equal((await activity()).id, "busy");
  work.steps = [{ kind: "text", id: "words", text: `\n${"Found it. ".repeat(100)}\nMore`, raw: SECRET }];
  const words = await activity();
  assert.equal(words.id, "words");
  assert.ok(String(words.text).startsWith("Found it.") && String(words.text).length <= 200);
  work.steps = [];
  assert.equal(await activity(), null);
});

test("approvals show the tool, reason and redacted arguments, and only while they can be answered", async (t) => {
  const { send, workspace, now } = await setup(t);
  const list = async () => (await send("GET", "/m/api/engagements/e1/approvals")).json.approvals as Items;
  const [shown] = await list();
  assert.equal(shown?.id, APPROVAL);
  assert.equal(shown?.tool, "sliver_generate");
  assert.equal(shown?.reason, "C2 implant deployment");
  assert.deepEqual(shown?.args, [{ name: "os", value: "linux" }, { name: "token", value: "***REDACTED***" }, { name: "nested", value: '{"a":1}' }]);
  assert.equal(JSON.stringify(shown).includes(SECRET), false);
  now.at += 299_000;
  assert.deepEqual(await list(), [], "too late to reach the agent in time");
  workspace.approvals = [approval({ created_at: "x" }), approval({ request_id: "../x" })];
  assert.deepEqual(await list(), [], "a request without a valid time or id");
});

test("a phone sees which run may do everything, and whether the agents ask at all", async (t) => {
  const { send, workspace } = await setup(t);
  assert.equal((await send("GET", "/m/api/engagements/e1")).json.asks, true);
  const list = async () => (await send("GET", "/m/api/engagements/e1/approvals")).json;
  assert.deepEqual((await list()).allowedRuns, []);
  assert.equal(((await list()).approvals as Items)[0]?.runId, RUN);
  workspace.allowedRuns = [RUN, SECRET, 4];
  workspace.approvals = [approval({ run_id: SECRET }), approval({ run_id: undefined })];
  const shown = await list();
  assert.deepEqual(shown.allowedRuns, [RUN]);
  assert.deepEqual((shown.approvals as Items).map(({ runId }) => runId), [null, null]);
});

test("a question is passed on without extra fields", async (t) => {
  const { send, workspace } = await setup(t);
  workspace.conversation.question = QUESTION;
  const { secret: _secret, ...question } = QUESTION;
  assert.deepEqual((await send("GET", CONVERSATION)).json.question, question);
});

/** Follow a conversation as a phone does; `events` fills up while it is open. */
function follow(t: TestContext, port: number, cookie: string) {
  const events: Array<{ event: string; data: Record<string, unknown> }> = [];
  let text = "";
  const waiters: Array<() => void> = [];
  let leave = () => {};
  const closed = new Promise<void>((resolve) => {
    const call = request({ port, host: "127.0.0.1", path: `${CONVERSATION}/stream`, headers: { host: HOST, cookie } }, (response) => {
      assert.equal(response.headers["content-type"], "text/event-stream");
      assert.equal(response.headers["x-secret"], undefined);
      response.on("data", (chunk) => {
        text += chunk;
        for (let end = text.indexOf("\n\n"); end >= 0; end = text.indexOf("\n\n")) {
          const [event, data] = text.slice(0, end).split("\n");
          text = text.slice(end + 2);
          if (event?.startsWith("event: ")) events.push({ event: event.slice(7), data: JSON.parse(data!.slice(6)) as Record<string, unknown> });
        }
        for (const wake of waiters.splice(0)) wake();
      });
      response.on("error", () => {});
      response.on("close", () => { for (const wake of waiters.splice(0)) wake(); resolve(); });
    });
    call.on("error", () => resolve());
    call.end();
    t.after(() => call.destroy());
    leave = () => call.destroy();
  });
  const until = async (count: number) => { while (events.length < count) await new Promise<void>((resolve) => waiters.push(resolve)); };
  return { events, until, closed, leave: () => leave() };
}
const opened = async (workspace: { streams: Set<unknown> }, count = 1) => { while (workspace.streams.size !== count) await new Promise((resolve) => setTimeout(resolve, 5)); };

test("live progress sends the latest messages first, then what changed, then the end", { timeout: 5000 }, async (t) => {
  const { port, cookie, workspace } = await setup(t);
  const phone = follow(t, port, cookie);
  await opened(workspace);
  const { items, objectives } = workspace.conversation;
  const order = items.map(({ id }) => id);
  workspace.emit("update", { items, order, objectives });
  await phone.until(1);
  assert.equal((phone.events[0]!.data.items as Items).length, 30);
  assert.equal((phone.events[0]!.data.order as string[]).length, 30);
  assert.equal(phone.events[0]!.data.more, true);
  // More output of the same step is no news for a line without output.
  workspace.emit("update", { items: [{ ...items[100], result: `${OUTPUT} and more` }], order });
  workspace.emit("update", { items: [{ kind: "agent", id: "new", text: "Found something", raw: SECRET }], order: [...order, "new"] });
  await phone.until(2);
  assert.deepEqual(phone.events[1]!.data.items, [{ kind: "agent", id: "new", text: "Found something" }]);
  assert.equal((phone.events[1]!.data.order as string[]).at(-1), "new");
  workspace.emit("idle", { ...workspace.conversation, running: false, runId: null });
  await phone.until(3);
  assert.equal(phone.events[2]!.event, "idle");
  assert.equal((phone.events[2]!.data.items as Items).length, 30);
  assert.equal(JSON.stringify(phone.events).includes(SECRET), false);
  assert.equal(JSON.stringify(phone.events).includes(OUTPUT), false);
});

test("the workspace connection closes when the phone leaves", { timeout: 5000 }, async (t) => {
  const { port, cookie, workspace } = await setup(t);
  const phone = follow(t, port, cookie);
  await opened(workspace);
  phone.leave();
  await opened(workspace, 0);
});

test("removing a phone closes its live connection and ends its access at once", { timeout: 5000 }, async (t) => {
  const { port, cookie, workspace, gateway, phone: device, send } = await setup(t);
  const phone = follow(t, port, cookie);
  await opened(workspace);
  assert.equal(gateway.remove(device.id), true);
  await phone.closed;
  await opened(workspace, 0);
  assert.equal((await send("GET", "/m/api/engagements")).status, 401);
  assert.deepEqual((await send("GET", "/m/api/session")).json, { state: "none" });
});

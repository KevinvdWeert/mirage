import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { Live } from "./live";
import { Refused, Unpaired, Unreachable } from "./send";
import type { Snapshot, WaitingMessage } from "./types";

const THREAD = "11111111-1111-4111-8111-111111111111";
const QUESTION = { id: "q1", header: "", question: "Which?", options: [], multiSelect: false, allowOther: true };

function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const server = {
    fail: null as Error | null,
    listed: "busy", updatedAt: "1",
    snapshot: { items: [{ kind: "agent", id: "a", text: "Hello" }], more: false, objectives: [], question: null, canResume: false, failure: null, running: true, runId: "r1" } as Snapshot,
    approvals: [] as Array<{ id: string; runId?: string }>,
    allowedRuns: [] as string[],
    asked: [] as string[],
    writes: [] as Array<{ path: string; body: Record<string, unknown> }>,
    refuse: null as Error | null,
    waiting: [] as WaitingMessage[],
  };
  const streams: FakeStream[] = [];
  class FakeStream extends EventTarget {
    closed = false;
    constructor(readonly url: string) { super(); streams.push(this); }
    close() { this.closed = true; }
    emit(type: string, data?: unknown) { this.dispatchEvent(Object.assign(new Event(type), { data: JSON.stringify(data) })); }
  }
  const live = new Live("e1", THREAD, {
    get: async (path) => {
      server.asked.push(path);
      if (server.fail) throw server.fail;
      if (path.endsWith("/approvals")) return { approvals: server.approvals, allowedRuns: server.allowedRuns };
      if (path.endsWith(THREAD)) return server.snapshot;
      return { conversations: [{ id: THREAD, title: "x", mode: "red", status: server.listed, updatedAt: server.updatedAt }], scopeReady: true, blocked: null, activeEngagement: null, asks: true, waiting: server.waiting };
    },
    send: async (path, body) => { server.writes.push({ path, body }); if (server.refuse) throw server.refuse; return { ok: true, runId: "r2" }; },
    stream: (url) => new FakeStream(url),
  });
  t.after(() => live.stop());
  const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  const wait = async (ms: number) => { t.mock.timers.tick(ms); await settle(); };
  const open = () => streams.filter(({ closed }) => !closed);
  const loads = () => server.asked.filter((path) => path.endsWith(THREAD)).length;
  return { server, streams, live, settle, wait, open, loads };
}

test("it loads the conversation and follows the run", async (t) => {
  const { live, settle, open } = setup(t);
  live.start();
  await settle();
  assert.equal(live.state.feed?.items.length, 1);
  assert.equal(live.state.fresh, true);
  assert.equal(open().length, 1);
  open()[0]!.emit("update", { items: [{ kind: "agent", id: "b", text: "More" }], order: ["a", "b"], more: false });
  assert.deepEqual(live.state.feed?.items.map(({ id }) => id), ["a", "b"]);
});

test("the end of a run closes the stream and shows the question", async (t) => {
  const { live, settle, open, server, streams } = setup(t);
  live.start();
  await settle();
  server.listed = "interrupted";
  open()[0]!.emit("idle", { ...server.snapshot, running: false, runId: null, question: QUESTION });
  await settle();
  assert.equal(live.state.feed?.question?.id, "q1");
  assert.equal(streams[0]!.closed, true);
});

test("a dropped stream is picked up again, with a reload for what was missed", async (t) => {
  const { live, settle, wait, open, server, streams, loads } = setup(t);
  live.start();
  await settle();
  server.snapshot = { ...server.snapshot, items: [...server.snapshot.items, { kind: "agent", id: "missed", text: "x" }] };
  streams[0]!.emit("error");
  assert.equal(open().length, 0);
  await wait(1000);
  assert.equal(loads(), 2);
  assert.equal(live.state.feed?.items.at(-1)?.id, "missed");
  assert.equal(open().length, 1);
});

test("without a connection it says that this is old, keeps it, and recovers by itself", async (t) => {
  const { live, settle, wait, server, open } = setup(t);
  live.start();
  await settle();
  const seen = live.state.seenAt;
  server.fail = new Unreachable();
  await wait(5000);
  assert.equal(live.state.fresh, false);
  assert.equal(live.state.seenAt, seen, "the time is the time of the last good answer");
  assert.equal(live.state.feed?.items.length, 1);
  assert.equal(open().length, 0, "a stream that may be dead is not trusted");
  server.fail = null;
  await wait(5000);
  assert.equal(live.state.fresh, true);
  assert.equal(open().length, 1);
});

test("a stream that died in silence is replaced once the run is over", async (t) => {
  const { live, settle, wait, server, open, streams } = setup(t);
  live.start();
  await settle();
  server.listed = "idle";
  server.snapshot = { ...server.snapshot, running: false, runId: null };
  await wait(5000);
  assert.equal(open().length, 1, "the list can be a moment behind");
  await wait(5000);
  await wait(5000);
  await wait(5000);
  assert.equal(live.state.feed?.running, false);
  assert.equal(streams[0]!.closed, true);
  assert.equal(open().length, 0);
});

test("in the background it asks nothing, and in the foreground it reloads first", async (t) => {
  const { live, settle, wait, server, open, loads } = setup(t);
  live.start();
  await settle();
  live.sleep();
  assert.equal(open().length, 0);
  const asked = server.asked.length;
  await wait(60_000);
  assert.equal(server.asked.length, asked);
  live.wake();
  assert.equal(live.state.fresh, false, "old until the reload is there");
  await settle();
  assert.equal(live.state.fresh, true);
  assert.equal(loads(), 2);
});

test("an answer that arrives after going to the background changes nothing", async (t) => {
  const { live, settle, open } = setup(t);
  live.start();
  live.sleep();
  await settle();
  assert.equal(live.state.feed, null);
  assert.equal(open().length, 0);
});

test("work started on the computer appears without a reload by hand", async (t) => {
  const { live, settle, wait, server, open, loads } = setup(t);
  server.listed = "idle";
  server.snapshot = { ...server.snapshot, running: false, runId: null };
  live.start();
  await settle();
  assert.equal(open().length, 0);
  await wait(5000);
  assert.equal(loads(), 1, "nothing changed, so nothing is loaded again");
  server.listed = "busy";
  server.snapshot = { ...server.snapshot, running: true, runId: "r3" };
  await wait(5000);
  assert.equal(open().length, 1);
});

test("an instruction goes out once and the run is followed", async (t) => {
  const { live, settle, server, open } = setup(t);
  server.listed = "idle";
  server.snapshot = { ...server.snapshot, running: false, runId: null, canResume: true };
  live.start();
  await settle();
  assert.equal(await live.message("Look at the login"), true);
  assert.deepEqual(server.writes, [{ path: `/m/api/engagements/e1/conversations/${THREAD}/message`, body: { text: "Look at the login" } }]);
  assert.deepEqual([live.state.feed?.running, live.state.feed?.runId], [true, "r2"]);
  assert.equal(open().length, 1);
});

test("stop names the run that is active now", async (t) => {
  const { live, settle, server } = setup(t);
  live.start();
  await settle();
  server.snapshot = { ...server.snapshot, runId: "newer" };
  await live.halt();
  assert.deepEqual(server.writes, [{ path: `/m/api/engagements/e1/conversations/${THREAD}/stop`, body: { runId: "newer" } }]);
  server.snapshot = { ...server.snapshot, running: false, runId: null };
  await live.halt();
  assert.equal(server.writes.length, 1, "a run that ended needs no stop");
});

test("an answer to an old question is refused and the new one is shown", async (t) => {
  const { live, settle, server } = setup(t);
  server.snapshot = { ...server.snapshot, running: false, question: QUESTION };
  live.start();
  await settle();
  server.refuse = new Refused("This question is no longer open.", 409, { question: { ...QUESTION, id: "q2" } });
  assert.equal(await live.answer("q1", "Web"), false);
  assert.deepEqual(server.writes[0]!.body, { questionId: "q1", answer: "Web" });
  assert.equal(live.state.feed?.question?.id, "q2");
  assert.equal(live.state.error, "This question is no longer open.");
});

test("a decision counts for one request, and a late one shows what is open", async (t) => {
  const { live, settle, server } = setup(t);
  server.approvals = [{ id: "one" }, { id: "two" }];
  live.start();
  await settle();
  assert.equal(await live.decide("one", "deny"), true);
  assert.deepEqual(live.state.approvals.map(({ id }) => id), ["two"]);
  server.refuse = new Refused("This request is no longer open.", 409, { approvals: [{ id: "three" }] });
  assert.equal(await live.decide("two", "allow"), false);
  assert.deepEqual(live.state.approvals.map(({ id }) => id), ["three"]);
});

test("a write waits for a face or finger, and then goes on by itself", async (t) => {
  const { live, settle, server } = setup(t);
  server.snapshot = { ...server.snapshot, running: false, runId: null };
  live.start();
  await settle();
  server.refuse = new Refused("Confirm first that it is you.", 403, { check: true });
  const sending = live.message("go");
  await settle();
  assert.deepEqual([live.state.confirming, live.state.error, server.writes.length], [true, null, 1]);
  server.refuse = null;
  live.confirmed(true);
  assert.equal(await sending, true);
  assert.deepEqual(server.writes[1], server.writes[0]);
  assert.deepEqual([live.state.confirming, live.state.busy], [false, false]);
});

test("a check that is called off sends nothing, and the draft stays", async (t) => {
  const { live, settle, server } = setup(t);
  live.start();
  await settle();
  server.refuse = new Refused("Confirm first that it is you.", 403, { check: true });
  const deciding = live.decide("one", "allow");
  await settle();
  live.confirmed(false);
  assert.equal(await deciding, false);
  assert.deepEqual([live.state.confirming, live.state.busy, live.state.error, server.writes.length], [false, false, null, 1]);
  const left = live.message("go");
  await settle();
  live.stop();
  assert.equal(await left, false, "leaving the conversation calls it off too");
});

test("a removed phone forgets everything", async (t) => {
  const { live, settle, wait, server, open } = setup(t);
  let removed = 0;
  live.start(() => { removed++; });
  await settle();
  server.fail = new Unpaired();
  await wait(5000);
  assert.equal(removed, 1);
  assert.equal(live.state.feed, null);
  assert.equal(open().length, 0);
  await wait(60_000);
  assert.equal(removed, 1, "and stops asking");
});

test("the switch closes what its run asked, and leaves the requests of another run", async (t) => {
  const { live, settle, server } = setup(t);
  server.approvals = [{ id: "a1", runId: "r1" }, { id: "a2", runId: "r9" }];
  live.start();
  await settle();
  assert.deepEqual(live.state.allowedRuns, []);
  assert.equal(await live.allowRun("r1", true), true);
  assert.deepEqual(server.writes, [{ path: `/m/api/engagements/e1/conversations/${THREAD}/allow-run`, body: { runId: "r1", allow: true } }]);
  assert.deepEqual([live.state.allowedRuns, live.state.approvals.map(({ id }) => id)], [["r1"], ["a2"]]);
  assert.equal(await live.allowRun("r1", false), true);
  assert.deepEqual(live.state.allowedRuns, []);
});

test("a switch that was refused stays off", async (t) => {
  const { live, settle, server } = setup(t);
  live.start();
  await settle();
  server.refuse = new Refused("This run is over.", 409);
  assert.equal(await live.allowRun("r1", true), false);
  assert.deepEqual([live.state.allowedRuns, live.state.error], [[], "This run is over."]);
});

test("a switch turned on elsewhere shows up by itself", async (t) => {
  const { live, settle, wait, server } = setup(t);
  live.start();
  await settle();
  server.allowedRuns = ["r1"];
  await wait(5000);
  assert.deepEqual(live.state.allowedRuns, ["r1"]);
});

test("while the agent works, a message is put in line and shows at once", async (t) => {
  const { live, settle, server } = setup(t);
  live.start();
  await settle();
  server.waiting = [{ id: "w1", conversation: THREAD, text: "Then this", at: 1, problem: null }];
  assert.equal(await live.wait("Then this"), true);
  await settle();
  assert.deepEqual(server.writes, [{ path: `/m/api/engagements/e1/conversations/${THREAD}/waiting`, body: { text: "Then this" } }]);
  assert.deepEqual(live.state.status?.waiting, server.waiting);
  assert.equal(live.state.feed?.runId, "r1", "the run on screen goes on");
});

test("a waiting message can be taken back, unless it was just sent", async (t) => {
  const { live, settle, server } = setup(t);
  server.waiting = [{ id: "w1", conversation: THREAD, text: "Then this", at: 1, problem: null }];
  live.start();
  await settle();
  assert.equal(await live.takeBack("w1"), true);
  assert.deepEqual(server.writes, [{ path: `/m/api/engagements/e1/conversations/${THREAD}/waiting/back`, body: { waiting: "w1" } }]);
  assert.deepEqual(live.state.status?.waiting, []);
  server.refuse = new Refused("This message was already sent or deleted.", 409);
  assert.equal(await live.takeBack("w1"), false);
  assert.equal(live.state.error, "This message was already sent or deleted.");
});

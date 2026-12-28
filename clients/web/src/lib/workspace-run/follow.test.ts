import assert from "node:assert/strict";
import { test } from "node:test";
import type { Client } from "@langchain/langgraph-sdk";
import { followRun } from "./follow";
import { settledStatus } from "./server";

function fakeBackend() {
  let joins = 0;
  let finish = () => {};
  const finished = new Promise<void>((resolve) => { finish = resolve; });
  let running = true;
  const client = {
    threads: { getState: async () => ({ values: { messages: [] }, next: [] }) },
    runs: {
      list: async () => (running ? [{ run_id: "r1", status: "running" }] : [{ run_id: "r1", status: "success" }]),
      async *joinStream() {
        joins += 1;
        yield { id: "1-0", event: "values", data: { messages: [{ id: "h1", type: "human", content: "go" }] } };
        await finished;
        running = false;
      },
    },
  } as unknown as Client;
  return { client, finish, joins: () => joins };
}

test("everyone watching a run shares one connection to the backend", async () => {
  const backend = fakeBackend();
  const first = followRun(backend.client, "thread-a");
  let changes = 0;
  const leave = first.subscribe(() => { changes += 1; });
  await first.ready;
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(changes, 1);

  // Leaving and coming back must not replay the run again.
  leave();
  const second = followRun(backend.client, "thread-a");
  assert.equal(second, first);
  assert.equal(backend.joins(), 1);

  backend.finish();
  await first.done;
  assert.notEqual(followRun(backend.client, "thread-a"), first);
});

test("a failing backend ends the follower, so the next visit tries again", async () => {
  const client = {
    threads: { getState: async () => { throw new Error("connection refused"); } },
    runs: { list: async () => [] },
  } as unknown as Client;
  const first = followRun(client, "thread-b");
  await assert.rejects(first.done, /refused/);
  assert.notEqual(followRun(client, "thread-b"), first);
});

test("a thread left busy by a crashed backend is not shown as running", async () => {
  const runs = (status: string) => ({ runs: { list: async () => [{ run_id: "r1", status }] } }) as unknown as Client;
  assert.equal(await settledStatus(runs("interrupted"), "t", "busy"), "interrupted");
  assert.equal(await settledStatus(runs("running"), "t", "busy"), "busy");
  assert.equal(await settledStatus(runs("success"), "t", "idle"), "idle");
});

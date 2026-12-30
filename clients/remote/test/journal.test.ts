import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { Journal } from "../src/journal.ts";
import { Refusal } from "../src/refusal.ts";
import { clock, DAY, folder } from "./helpers.ts";

const file = (dir: string) => path.join(dir, "writes.jsonl");

test("the same write is sent once and gets the same answer, also after a restart", async (t) => {
  const dir = folder(t);
  let sent = 0;
  const send = async () => ({ runId: `run-${++sent}` });
  const journal = new Journal(file(dir));
  assert.deepEqual(await Promise.all([journal.once("a", send), journal.once("a", send)]), [{ runId: "run-1" }, { runId: "run-1" }]);
  assert.deepEqual(await new Journal(file(dir)).once("a", send), { runId: "run-1" });
  assert.deepEqual(await journal.once("b", send), { runId: "run-2" });
});

test("a refused write may be sent again", async (t) => {
  const journal = new Journal(file(folder(t)));
  await assert.rejects(journal.once("a", async () => { throw new Refusal(409, "Busy."); }), /Busy/);
  assert.deepEqual(await journal.once("a", async () => ({ runId: "r" })), { runId: "r" });
});

test("a write with an unknown result is never sent again", async (t) => {
  const dir = folder(t);
  const journal = new Journal(file(dir));
  let sent = 0;
  const lost = async () => { sent += 1; throw new Error("connection lost"); };
  const uncertain = (error: unknown) => error instanceof Refusal && error.status === 409 && error.detail.uncertain === true;
  await assert.rejects(journal.once("a", lost), uncertain);
  await assert.rejects(journal.once("a", lost), uncertain);
  await assert.rejects(new Journal(file(dir)).once("a", lost), uncertain);
  assert.equal(sent, 1);
});

test("a crash halfway counts as an unknown result", async (t) => {
  const dir = folder(t);
  void new Journal(file(dir)).once("a", () => new Promise(() => {}));
  await assert.rejects(new Journal(file(dir)).once("a", async () => ({})), /not certain/);
});

test("old writes are cleaned up", async (t) => {
  const dir = folder(t);
  const now = clock();
  await new Journal(file(dir), now).once("old", async () => ({}));
  now.at += 8 * DAY;
  await new Journal(file(dir), now).once("new", async () => ({}));
  assert.equal(readFileSync(file(dir), "utf8").includes("old"), false);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { Refused, Sender, Unpaired, Unreachable } from "./send";

const answer = (status: number, body: unknown) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

/** A connection that answers with each of these in turn; an error is a dropped connection. */
function connection(...answers: Array<Response | Error>) {
  const sent: Array<{ path: string; body: { id: string } & Record<string, unknown> }> = [];
  const sender = new Sender(async (path, body) => {
    sent.push({ path, body: JSON.parse(body) as { id: string } });
    const next = answers.shift() ?? new TypeError("offline");
    if (next instanceof Error) throw next;
    return next;
  }, async () => {});
  return { sent, sender };
}

test("a dropped connection is tried again with the same id", async () => {
  const { sent, sender } = connection(new TypeError("dropped"), answer(502, "<html>"), answer(200, { ok: true, runId: "r" }));
  assert.deepEqual(await sender.send("/m/api/x", { text: "go" }), { ok: true, runId: "r" });
  assert.equal(sent.length, 3);
  assert.deepEqual(new Set(sent.map(({ body }) => body.id)).size, 1);
  assert.deepEqual({ ...sent[2]!.body, id: "" }, { text: "go", id: "" });
});

test("sending the same text again after no answer keeps the id, so it cannot arrive twice", async () => {
  const { sent, sender } = connection();
  await assert.rejects(sender.send("/m/api/x", { text: "go" }), Unreachable);
  await assert.rejects(sender.send("/m/api/x", { text: "go" }), Unreachable);
  await assert.rejects(sender.send("/m/api/x", { text: "other" }), Unreachable);
  const ids = sent.map(({ body }) => body.id);
  assert.equal(new Set(ids).size, 2);
  assert.equal(ids[0], ids[ids.length / 3]);
});

test("the same text after an answer is a new instruction", async () => {
  const { sent, sender } = connection(answer(200, { ok: true }), answer(409, { error: "Busy." }), answer(200, { ok: true }));
  await sender.send("/m/api/x", { text: "go" });
  await assert.rejects(sender.send("/m/api/x", { text: "go" }), (error: Error) => error instanceof Refused && error.message === "Busy.");
  await sender.send("/m/api/x", { text: "go" });
  assert.equal(new Set(sent.map(({ body }) => body.id)).size, 3);
});

test("a refusal is not repeated and keeps what is open now", async () => {
  const { sent, sender } = connection(answer(409, { error: "This question is no longer open.", question: { id: "q2" } }));
  await assert.rejects(sender.send("/m/api/x", {}), (error: Error) => error instanceof Refused && (error.body.question as { id: string }).id === "q2");
  assert.equal(sent.length, 1);
});

test("a phone that was removed is told so", async () => {
  const { sender } = connection(answer(401, { error: "This phone is not paired." }));
  await assert.rejects(sender.send("/m/api/x", {}), Unpaired);
});

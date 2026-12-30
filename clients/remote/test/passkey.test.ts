import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { MINUTE } from "./helpers.ts";
import { authenticator } from "./phone-keys.ts";
import { ADDRESS, HOST, setup, uuid } from "./setup.ts";
import { APPROVAL, QUESTION, RUN, THREAD } from "./stand-in.ts";

const PATH = "/m/api/passkey";
const CONVERSATION = `/m/api/engagements/e1/conversations/${THREAD}`;
const DECISION = `/m/api/engagements/e1/approvals/${APPROVAL}`;

async function phoneWithKey(t: TestContext) {
  const all = await setup(t);
  const key = authenticator(HOST, ADDRESS);
  const challenge = async () => (await all.send("GET", PATH)).json.challenge as string;
  const add = async (change: Parameters<typeof key.create>[1] = {}) => all.send("POST", PATH, { id: uuid(), ...key.create(await challenge(), change) });
  const check = async (change: Parameters<typeof key.sign>[1] = {}, extra = {}) => all.send("POST", `${PATH}/check`, { id: uuid(), ...key.sign(await challenge(), change), ...extra });
  const message = (id = uuid()) => all.send("POST", `${CONVERSATION}/message`, { id, text: "Look at the login page" });
  return { ...all, key, challenge, add, check, message };
}

test("without a passkey a paired phone needs no check", async (t) => {
  const { send, message, workspace } = await phoneWithKey(t);
  const { json } = await send("GET", PATH);
  assert.deepEqual([json.credential, typeof json.challenge], [null, "string"]);
  assert.equal((await message()).status, 200);
  assert.equal(workspace.writes().length, 1);
});

test("with a passkey the last check may be 15 minutes old", async (t) => {
  const { add, check, message, now, workspace, store, key } = await phoneWithKey(t);
  assert.equal((await add()).status, 200);
  assert.equal(store.devices()[0]!.passkey!.id, key.id);
  now.at += 15 * MINUTE;
  assert.equal((await message()).status, 200);
  now.at += 1;
  const refused = await message();
  assert.deepEqual([refused.status, refused.json.check], [403, true]);
  assert.equal(workspace.writes().length, 1);
  assert.equal((await check()).status, 200);
  assert.equal((await message()).status, 200);
  assert.equal(workspace.writes().length, 2);
});

test("what steers the agent needs the check; stopping and denying never do", async (t) => {
  const { add, now, send, workspace } = await phoneWithKey(t);
  await add();
  now.at += 16 * MINUTE;
  workspace.conversation.question = QUESTION;
  const refused = [
    await send("POST", `${CONVERSATION}/message`, { id: uuid(), text: "x" }),
    await send("POST", `${CONVERSATION}/waiting`, { id: uuid(), text: "x" }),
    await send("POST", `${CONVERSATION}/answer`, { id: uuid(), questionId: QUESTION.id, answer: "Web" }),
    await send("POST", `${CONVERSATION}/resume`, { id: uuid() }),
    await send("POST", DECISION, { id: uuid(), decision: "allow" }),
    await send("POST", `${CONVERSATION}/allow-run`, { id: uuid(), runId: RUN, allow: true }),
  ];
  assert.deepEqual(refused.map(({ status, json }) => [status, json.check]), refused.map(() => [403, true]));
  assert.equal(workspace.writes().length, 0);
  workspace.approvals = [{ ...workspace.approvals[0] as object, created_at: now.at / 1000 }];
  assert.equal((await send("POST", DECISION, { id: uuid(), decision: "deny" })).status, 200);
  assert.equal((await send("POST", `${CONVERSATION}/allow-run`, { id: uuid(), runId: RUN, allow: false })).status, 200);
  assert.equal((await send("POST", `${CONVERSATION}/stop`, { id: uuid(), runId: RUN })).status, 200);
  assert.equal((await send("GET", CONVERSATION)).status, 200);
});

test("the same write goes on after the check, and a repeat of a sent one needs none", async (t) => {
  const { add, check, now, message, workspace } = await phoneWithKey(t);
  await add();
  now.at += 16 * MINUTE;
  const id = uuid();
  assert.equal((await message(id)).status, 403);
  await check();
  assert.equal((await message(id)).status, 200);
  now.at += 16 * MINUTE;
  // The phone missed the answer. Asking for a check here would make it send again.
  assert.equal((await message(id)).status, 200);
  assert.equal(workspace.writes().length, 1);
});

test("a check that is not from this phone, for this moment, does not count", async (t) => {
  const { add, check, challenge, key, now, send, message } = await phoneWithKey(t);
  await add();
  now.at += 16 * MINUTE;
  const stranger = authenticator(HOST, ADDRESS);
  const used = key.sign(await challenge());
  assert.equal((await send("POST", `${PATH}/check`, { id: uuid(), ...used })).status, 200);
  now.at += 16 * MINUTE;
  const attempts = {
    "used before": await send("POST", `${PATH}/check`, { id: uuid(), ...used }),
    "other challenge": await send("POST", `${PATH}/check`, { id: uuid(), ...key.sign("AAAA") }),
    "other key": await send("POST", `${PATH}/check`, { id: uuid(), ...stranger.sign(await challenge()), credential: key.id }),
    "other key and name": await send("POST", `${PATH}/check`, { id: uuid(), ...stranger.sign(await challenge()) }),
    "other site": await check({ origin: "https://evil.test" }),
    "other site id": await check({ host: "evil.test" }),
    "inside another site": await check({ crossOrigin: true }),
    "no face or finger": await check({ flags: 0x01 }),
    "nobody there": await check({ flags: 0x04 }),
    "made for adding": await check({ type: "webauthn.create" }),
    "signature changed": await check({}, { signature: Buffer.from("no").toString("base64url") }),
    "no text": await check({}, { signature: 5 }),
    "unknown field": await check({}, { extra: 1 }),
  };
  for (const [name, { status }] of Object.entries(attempts)) assert.ok([400, 403].includes(status), `${name}: ${status}`);
  assert.equal((await message()).status, 403);
});

test("a challenge works for five minutes", async (t) => {
  const { add, challenge, key, now, send } = await phoneWithKey(t);
  await add();
  const old = key.sign(await challenge());
  now.at += 5 * MINUTE;
  assert.equal((await send("POST", `${PATH}/check`, { id: uuid(), ...old })).status, 403);
});

test("a stolen phone cannot replace the passkey", async (t) => {
  const { add, now, challenge, send, message, store, key } = await phoneWithKey(t);
  await add();
  now.at += 16 * MINUTE;
  const other = authenticator(HOST, ADDRESS);
  assert.equal((await send("POST", PATH, { id: uuid(), ...other.create(await challenge()) })).status, 409);
  assert.equal(store.devices()[0]!.passkey!.id, key.id);
  assert.equal((await message()).status, 403);
});

test("a passkey that cannot be checked later is not added", async (t) => {
  const { add, key, challenge, send, store } = await phoneWithKey(t);
  const attempts = [
    await add({ flags: 0x41 }), await add({ origin: "https://evil.test" }), await add({ host: "evil.test" }), await add({ type: "webauthn.get" }),
    await send("POST", PATH, { id: uuid(), ...key.create("AAAA") }),
    ...await Promise.all(["AAAA", authenticator(HOST, ADDRESS, "secp384r1").publicKey, 5].map(async (publicKey) => send("POST", PATH, { id: uuid(), ...key.create(await challenge()), publicKey }))),
    await send("POST", PATH, { id: uuid(), ...key.create(await challenge()), credential: "other" }),
  ];
  for (const [index, { status }] of attempts.entries()) assert.ok([400, 403].includes(status), `${index}: ${status}`);
  assert.equal(store.devices()[0]!.passkey, undefined);
});

test("a phone with an RSA key works too", async (t) => {
  const { send, now, challenge } = await phoneWithKey(t);
  const key = authenticator(HOST, ADDRESS, "rsa");
  assert.equal((await send("POST", PATH, { id: uuid(), ...key.create(await challenge()) })).status, 200);
  now.at += 16 * MINUTE;
  assert.equal((await send("POST", `${PATH}/check`, { id: uuid(), ...key.sign(await challenge()) })).status, 200);
});

test("only a paired phone and our own page can use the passkey", async (t) => {
  const { send, key, challenge, store } = await phoneWithKey(t);
  assert.equal((await send("GET", PATH, undefined, { cookie: null })).status, 401);
  const body = { id: uuid(), ...key.create(await challenge()) };
  assert.equal((await send("POST", PATH, body, { cookie: null })).status, 401);
  assert.equal((await send("POST", PATH, body, { origin: "https://evil.test" })).status, 403);
  assert.equal(store.devices()[0]!.passkey, undefined);
});

test("the log and the computer show it, without the key", async (t) => {
  const { add, check, now, store } = await phoneWithKey(t);
  await add();
  now.at += 16 * MINUTE;
  await check();
  await check({ flags: 0x01 });
  assert.deepEqual(store.readLog().map(({ action }) => action), ["add passkey", "check passkey", "check passkey (failed)"]);
  const { answer } = await import("../src/control.ts");
  const { phones } = answer(store, null, "status", "") as unknown as { phones: Array<Record<string, unknown>> };
  assert.equal(phones[0]!.passkey, true);
  assert.ok(!JSON.stringify(phones).includes(store.devices()[0]!.passkey!.key));
});

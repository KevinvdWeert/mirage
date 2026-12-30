import assert from "node:assert/strict";
import { connect } from "node:net";
import { test } from "node:test";
import { ADDRESS, COOKIE, HOST, setup, uuid } from "./setup.ts";
import { approval, APPROVAL, BLUE_THREAD, QUESTION, RUN, SECRET, THREAD } from "./stand-in.ts";

const THREAD_URL = `/m/api/engagements/e1/conversations/${THREAD}`;
const APPROVAL_URL = `/m/api/engagements/e1/approvals/${APPROVAL}`;

test("an instruction goes to the existing conversation, built by the gateway itself", async (t) => {
  const { send, workspace, store } = await setup(t);
  const answer = await send("POST", `${THREAD_URL}/message`, { id: uuid(), text: "Go on" });
  assert.deepEqual([answer.status, answer.json], [200, { ok: true, runId: RUN }]);
  const [write, ...rest] = workspace.writes();
  assert.deepEqual(rest, []);
  assert.deepEqual([write?.method, write?.url, write?.body], ["POST", "/api/engagements/e1/runs", { threadId: THREAD, mode: "red", action: "message", value: "Go on" }]);
  assert.equal(write?.headers.origin, workspace.origin);
  assert.equal(write?.headers.cookie, undefined);
  assert.deepEqual(store.readLog().map(({ phone, action }) => [phone, action]), [["Pixel", "send instruction"]]);
  assert.equal(JSON.stringify(store.readLog()).includes("Go on"), false);
});

test("the mode comes from the conversation, never from the phone", async (t) => {
  const { send, workspace } = await setup(t);
  await send("POST", `/m/api/engagements/e1/conversations/${BLUE_THREAD}/message`, { id: uuid(), text: "Go on" });
  assert.equal((workspace.writes()[0]?.body as { mode: string }).mode, "blue");
});

test("a phone cannot start a conversation or add fields", async (t) => {
  const { send, workspace } = await setup(t);
  const unknown = await send("POST", `/m/api/engagements/e1/conversations/${uuid()}/message`, { id: uuid(), text: "Go" });
  assert.equal(unknown.status, 404);
  for (const extra of [{ mode: "plan" }, { threadId: null }, { target: "https://other.test" }, { action: "message" }, { __proto__x: 1 }]) {
    assert.equal((await send("POST", `${THREAD_URL}/message`, { id: uuid(), text: "Go", ...extra })).status, 400, JSON.stringify(extra));
  }
  for (const body of [{ text: "Go" }, { id: "1", text: "Go" }, { id: uuid() }, { id: uuid(), text: "  " }, { id: uuid(), text: 5 }, { id: uuid(), text: "x".repeat(20_001) }]) {
    assert.equal((await send("POST", `${THREAD_URL}/message`, body)).status, 400);
  }
  assert.deepEqual(workspace.writes(), []);
});

test("the same write twice reaches the agent once", async (t) => {
  const { send, workspace } = await setup(t);
  const body = { id: uuid(), text: "Go on" };
  const answers = await Promise.all([send("POST", `${THREAD_URL}/message`, body), send("POST", `${THREAD_URL}/message`, body)]);
  answers.push(await send("POST", `${THREAD_URL}/message`, body));
  assert.deepEqual(answers.map(({ status, json }) => [status, json.runId]), [[200, RUN], [200, RUN], [200, RUN]]);
  assert.equal(workspace.writes().length, 1);
});

test("a lost answer is not repeated, a refusal may be tried again", async (t) => {
  const { send, workspace } = await setup(t);
  const lost = { id: uuid(), text: "Go on" };
  workspace.write = (response) => response.destroy();
  for (let attempt = 0; attempt < 2; attempt++) {
    const answer = await send("POST", `${THREAD_URL}/message`, lost);
    assert.deepEqual([answer.status, answer.json.uncertain], [409, true]);
  }
  assert.equal(workspace.writes().length, 1);
  const busy = { id: uuid(), text: "Go on" };
  workspace.write = (response) => { response.writeHead(409, { "content-type": "application/json" }); response.end(JSON.stringify({ error: "The agent is still working.", secret: SECRET })); };
  const refused = await send("POST", `${THREAD_URL}/message`, busy);
  assert.deepEqual([refused.status, refused.json], [409, { error: "The agent is still working." }]);
  workspace.write = null;
  assert.equal((await send("POST", `${THREAD_URL}/message`, busy)).status, 200);
});

test("an answer counts only for the question on screen", async (t) => {
  const { send, workspace } = await setup(t);
  const url = `${THREAD_URL}/answer`;
  workspace.conversation.question = { ...QUESTION, id: "call-2", question: "Now which port?" };
  const old = await send("POST", url, { id: uuid(), questionId: "call-1", answer: "Web" });
  assert.equal(old.status, 409);
  assert.equal((old.json.question as { id: string }).id, "call-2");
  assert.equal(old.text.includes(SECRET), false);
  workspace.conversation.question = null;
  assert.deepEqual((await send("POST", url, { id: uuid(), questionId: "call-1", answer: "Web" })).json.question, null);
  assert.deepEqual(workspace.writes(), []);

  workspace.conversation.question = QUESTION;
  for (const answer of ["Else", "", [], ["Web", "Mail"], ["Web", 1], { label: "Web" }, null]) {
    assert.equal((await send("POST", url, { id: uuid(), questionId: "call-1", answer })).status, 400, JSON.stringify(answer));
  }
  assert.equal((await send("POST", url, { id: uuid(), questionId: "call-1", answer: "Web" })).status, 200);
  assert.deepEqual(workspace.writes().map(({ body }) => body), [{ threadId: THREAD, mode: "red", action: "answer", value: "Web", questionId: "call-1" }]);

  workspace.conversation.question = { ...QUESTION, multiSelect: true, allowOther: true };
  assert.equal((await send("POST", url, { id: uuid(), questionId: "call-1", answer: ["Web", "Another host"] })).status, 200);
});

test("an approval is allowed or denied, never changed", async (t) => {
  const { send, workspace, store } = await setup(t);
  for (const body of [{ decision: "redirect" }, { decision: "allow", redirect_args: { a: 1 } }, { decision: "allow", args: {} }, { decision: "ALLOW" }, {}]) {
    assert.equal((await send("POST", APPROVAL_URL, { id: uuid(), ...body })).status, 400, JSON.stringify(body));
  }
  assert.deepEqual(workspace.writes(), []);
  assert.equal((await send("POST", APPROVAL_URL, { id: uuid(), decision: "allow" })).status, 200);
  assert.equal((await send("POST", APPROVAL_URL, { id: uuid(), decision: "deny" })).status, 200);
  assert.deepEqual(workspace.writes().map(({ url, body }) => [url, body]), [
    ["/api/engagements/e1/approvals", { request_id: APPROVAL, action: "allow" }], ["/api/engagements/e1/approvals", { request_id: APPROVAL, action: "deny" }],
  ]);
  assert.deepEqual(store.readLog().map(({ action }) => action), ["allow action", "deny action"]);
});

test("a decision for a request that is gone or too old is refused and shows what is open now", async (t) => {
  const { send, workspace, now } = await setup(t);
  const next = "55555555-5555-4555-8555-555555555555";
  workspace.approvals = [approval({ request_id: next })];
  const answer = await send("POST", APPROVAL_URL, { id: uuid(), decision: "allow" });
  assert.equal(answer.status, 409);
  assert.deepEqual((answer.json.approvals as Array<{ id: string }>).map(({ id }) => id), [next]);
  workspace.approvals = [approval()];
  now.at += 300_000;
  assert.equal((await send("POST", APPROVAL_URL, { id: uuid(), decision: "allow" })).status, 409);
  assert.deepEqual(workspace.writes(), []);
});

test("the switch covers one run, in both directions, and nothing else", async (t) => {
  const { send, workspace, store } = await setup(t);
  const url = `${THREAD_URL}/allow-run`;
  for (const body of [{ runId: RUN }, { runId: RUN, allow: "true" }, { runId: RUN, allow: 1 }, { runId: "x", allow: true }, { allow: true }, { runId: RUN, allow: true, forever: true }]) {
    assert.equal((await send("POST", url, { id: uuid(), ...body })).status, 400, JSON.stringify(body));
  }
  assert.deepEqual(workspace.writes(), []);
  for (const allow of [true, false]) assert.equal((await send("POST", url, { id: uuid(), runId: RUN, allow })).status, 200);
  assert.deepEqual(workspace.writes().map(({ method, url: to, body }) => [method, to, body]), [true, false].map((allow) => ["POST", "/api/engagements/e1/approvals/run", { threadId: THREAD, runId: RUN, allow }]));
  assert.deepEqual(store.readLog().map(({ action }) => action), ["allow everything in this run", "ask again in this run"]);
  workspace.write = (response) => { response.writeHead(409, { "content-type": "application/json" }); response.end('{"error":"This run is over."}'); };
  const late = await send("POST", url, { id: uuid(), runId: RUN, allow: true });
  assert.deepEqual([late.status, late.json.error], [409, "This run is over."]);
});

test("stop ends exactly the run on screen, and works when it already ended", async (t) => {
  const { send, workspace, store } = await setup(t);
  assert.equal((await send("POST", `${THREAD_URL}/stop`, { id: uuid(), runId: "x" })).status, 400);
  assert.equal((await send("POST", `${THREAD_URL}/stop`, { id: uuid(), runId: RUN })).status, 200);
  assert.deepEqual(workspace.writes().map(({ method, url, body }) => [method, url, body]), [["DELETE", "/api/engagements/e1/runs", { threadId: THREAD, runId: RUN }]]);
  // The backend reports an error for a run that is over; there is nothing left to stop.
  workspace.write = (response) => { response.writeHead(502, { "content-type": "application/json" }); response.end('{"error":"x"}'); };
  const failed = { id: uuid(), runId: RUN };
  assert.equal((await send("POST", `${THREAD_URL}/stop`, failed)).status, 502, "still running, so stop did not work");
  assert.equal((await send("POST", `${THREAD_URL}/stop`, failed)).status, 502, "and it is tried again");
  assert.equal(workspace.writes().length, 3);
  workspace.conversation.runId = null;
  workspace.conversation.running = false;
  assert.equal((await send("POST", `${THREAD_URL}/stop`, { id: uuid(), runId: RUN })).status, 200);
  assert.deepEqual([...new Set(store.readLog().map(({ action }) => action))], ["stop run", "stop run (failed)"]);
});

test("resume continues the conversation", async (t) => {
  const { send, workspace } = await setup(t);
  assert.equal((await send("POST", `${THREAD_URL}/resume`, { id: uuid() })).status, 200);
  assert.deepEqual(workspace.writes()[0]?.body, { threadId: THREAD, mode: "red", action: "resume" });
});

test("pairing: the code gives a waiting phone, and only a yes on the desktop gives access", async (t) => {
  const { send, workspace, gateway, pairing, store } = await setup(t);
  const { code } = pairing.open();
  const pair = (body: unknown) => send("POST", "/m/api/pair", body, { cookie: null });
  assert.equal((await pair({ code: "2222-2222", name: "iPhone" })).status, 403);
  assert.equal((await pair({ code, name: " " })).status, 400);
  assert.equal((await pair({ code, name: "iPhone", extra: 1 })).status, 400);
  const answer = await pair({ code, name: "iPhone" });
  assert.deepEqual([answer.status, answer.json], [200, { state: "waiting" }]);
  const set = answer.headers["set-cookie"] ?? "";
  assert.match(set, /^__Host-mirage_remote=[\w-]{43}; Path=\/; Max-Age=2592000; Secure; HttpOnly; SameSite=Strict$/);
  const cookie = set.split(";")[0]!;
  const session = async () => (await send("GET", "/m/api/session", undefined, { cookie })).json;
  assert.deepEqual(await session(), { state: "waiting" });
  assert.equal((await send("GET", "/m/api/engagements", undefined, { cookie })).status, 401);
  assert.deepEqual(workspace.seen, []);
  assert.equal((await pair({ code, name: "Other" })).status, 403, "used");

  assert.equal(gateway.confirm(pairing.waiting()[0]!.id)?.name, "iPhone");
  assert.deepEqual(await session(), { state: "paired", name: "iPhone" });
  assert.equal((await send("GET", "/m/api/engagements", undefined, { cookie })).status, 200);
  assert.deepEqual(store.readLog().map(({ phone, action }) => [phone, action]), [["iPhone", "paired"]]);
});

test("the messages for a wrong, used and expired code are the same", async (t) => {
  const { send, pairing, now } = await setup(t);
  const pair = async (code: string) => { const { status, text } = await send("POST", "/m/api/pair", { code, name: "iPhone" }, { cookie: null }); return `${status} ${text}`; };
  const answers = [await pair("2222-2222")];
  const expired = pairing.open().code;
  now.at += 120_000;
  answers.push(await pair(expired));
  const burnt = pairing.open().code;
  for (let attempt = 0; attempt < 5; attempt++) answers.push(await pair("2222-2222"));
  answers.push(await pair(burnt));
  assert.equal(new Set(answers).size, 1, answers.join("\n"));
});

test("a session ends after 30 days without use, and its cookie is renewed by use", async (t) => {
  const { send, now } = await setup(t);
  assert.match((await send("GET", "/m/api/session")).headers["set-cookie"] ?? "", new RegExp(`^${COOKIE}=.*Max-Age=2592000`));
  now.at += 30 * 24 * 60 * 60_000 + 1;
  assert.equal((await send("GET", "/m/api/engagements")).status, 401);
});

test("a phone that is removed while it sends does nothing", { timeout: 5000 }, async (t) => {
  const { port, cookie, gateway, phone, workspace } = await setup(t);
  const body = JSON.stringify({ id: uuid(), text: "Go on" });
  const answer = await new Promise<string>((resolve) => {
    const socket = connect(port, "127.0.0.1", () => {
      socket.write(`POST ${THREAD_URL}/message HTTP/1.1\r\nhost: ${HOST}\r\ncookie: ${cookie}\r\norigin: ${ADDRESS}\r\ncontent-type: application/json\r\nconnection: close\r\ncontent-length: ${body.length}\r\n\r\n${body.slice(0, 5)}`);
      setTimeout(() => { gateway.remove(phone.id); socket.write(body.slice(5)); }, 50);
    });
    let text = "";
    socket.on("data", (chunk) => { text += chunk; });
    socket.on("error", () => {});
    socket.on("close", () => resolve(text));
  });
  assert.equal(answer.includes("200 OK"), false);
  assert.deepEqual(workspace.seen, []);
});

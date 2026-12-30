import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const file = (name: string) => readFileSync(new URL(`../../../public/m/${name}`, import.meta.url), "utf8");

interface Shown { title: string; options: { tag?: string; body?: string; data?: { place: string } } }
interface Client { focus: () => Promise<unknown>; postMessage: (message: unknown) => void }

/** The service worker with the events it listens to. Every kind of storage is absent, so using it fails. */
function worker(fetch: () => Promise<Response>, clients: Client[] = []) {
  const listeners: Record<string, (event: unknown) => void> = {};
  const shown: Shown[] = [];
  const opened: string[] = [];
  runInNewContext(file("sw.js"), { fetch, Response, URLSearchParams, self: {
    addEventListener: (type: string, listener: () => void) => { listeners[type] = listener; },
    registration: { showNotification: async (title: string, options: Shown["options"]) => { shown.push({ title, options }); } },
    clients: { matchAll: async () => clients, openWindow: async (url: string) => { opened.push(url); } },
  } });
  const wait = async (type: string, event: object) => {
    let done: Promise<unknown> = Promise.resolve();
    listeners[type]!({ ...event, waitUntil: (value: Promise<unknown>) => { done = value; } });
    await done;
  };
  const ask = async (mode: string) => {
    let answer: Promise<Response> | null = null;
    listeners.fetch!({ request: { mode }, respondWith: (value: Promise<Response>) => { answer = value; } });
    return answer as Response | null;
  };
  const push = (news: unknown) => wait("push", { data: news === undefined ? null : { json: () => (typeof news === "string" ? JSON.parse(news) as unknown : news) } });
  const click = (data: unknown) => wait("notificationclick", { notification: { data, close: () => {} } });
  return Object.assign(ask, { push, click, shown, opened });
}

test("the service worker leaves data and files alone, so it cannot keep them", async () => {
  const ask = worker(async () => { throw new Error("not its business"); });
  for (const mode of ["cors", "same-origin", "no-cors"]) assert.equal(await ask(mode), null);
  assert.doesNotMatch(file("sw.js").replace(/^\/\/.*$/gm, ""), /cache|indexedDB/i);
});

test("a phone without a connection gets a clear page", async () => {
  const offline = await worker(async () => { throw new TypeError("offline"); })("navigate");
  assert.equal(offline?.status, 503);
  assert.match(await offline!.text(), /cannot reach the computer/);
  const online = new Response("app");
  assert.equal(await worker(async () => online)("navigate"), online);
});

test("the app on the home screen opens the phone page and stays inside it", () => {
  const manifest = JSON.parse(file("manifest.webmanifest")) as { start_url: string; scope: string; display: string; icons: Array<{ src: string }> };
  assert.deepEqual([manifest.start_url, manifest.scope, manifest.display], ["/m", "/m", "standalone"]);
  assert.ok(manifest.icons.every(({ src }) => /^\/m\/icon-(192|512)\.png$/.test(src)));
});

const nowhere = async () => { throw new Error("offline"); };
const CONVERSATION = "11111111-1111-4111-8111-111111111111";

test("a notification says in general words what Mirage needs", async () => {
  const { push, shown } = worker(nowhere);
  for (const kind of ["approval", "question", "finished", "failed"]) await push({ kind, engagement: "e1", conversation: CONVERSATION, tag: "t", title: "noctua", body: "noctua" });
  assert.deepEqual(shown.map(({ title }) => title), ["Mirage needs your approval", "Mirage has a question for you", "The run is finished", "The run stopped on an error"]);
  assert.ok(!JSON.stringify(shown).includes("noctua"));
  assert.ok(shown.every(({ options }) => options.tag === "t"));
});

test("every message shows a notification, because a phone stops messages that show nothing", async () => {
  const { push, shown } = worker(nowhere);
  for (const news of [undefined, "no json", null, {}, { kind: "constructor" }]) await push(news);
  assert.deepEqual(shown.map(({ title }) => title), Array(5).fill("Mirage has news"));
});

test("a tap opens the conversation, in the app when that is open", async () => {
  const news = { kind: "question", engagement: "e1", conversation: CONVERSATION, tag: "t" };
  const closed = worker(nowhere);
  await closed.push(news);
  await closed.click(closed.shown[0]!.options.data);
  assert.deepEqual(closed.opened, [`/m#e=e1&c=${CONVERSATION}`]);
  const messages: unknown[] = [];
  let focused = 0;
  const open = worker(nowhere, [{ focus: async () => { focused += 1; }, postMessage: (message) => messages.push(message) }]);
  await open.push({ ...news, conversation: undefined });
  await open.click(open.shown[0]!.options.data);
  assert.deepEqual([open.opened, focused], [[], 1]);
  assert.equal(JSON.stringify(messages), JSON.stringify([{ place: "#e=e1" }]));
});

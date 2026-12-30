import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { closedOrigin } from "./helpers.ts";
import path from "node:path";
import { test } from "node:test";
import { Workspace } from "../src/workspace.ts";
import { setup, uuid } from "./setup.ts";
import { SECRET, THREAD } from "./stand-in.ts";

const APP = path.join(import.meta.dirname, "../../web/src/app");
const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE", "PROPFIND"];

/** Every page and API route of the workspace, with real ids filled in. */
const ROUTES = readdirSync(APP, { recursive: true, encoding: "utf8" })
  .filter((file) => /(^|\/)(route\.ts|page\.tsx)$/.test(file))
  .map((file) => `/${path.dirname(file)}`.replace(/\/\([^)]+\)/g, "").replace("[threadId]", THREAD).replace("[id]", "e1").replace("[name]", "noctua").replace("[...path]", "plan/roe.json").replace(/\/\.?$/, "") || "/");

/** The gateway has its own API below /m/api; these are the only names it shares with the workspace. */
const SHARED = new Set(["/m/api/engagements", "/m/api/usage", `/m/api/engagements/e1/conversations/${THREAD}`, `/m/api/engagements/e1/conversations/${THREAD}/stream`, "/m/api/engagements/e1", "/m/api/engagements/e1/findings", "/m/api/engagements/e1/approvals"]);

test("no workspace route is reachable, whatever the method, also for a paired phone", async (t) => {
  const { send, workspace } = await setup(t);
  assert.ok(ROUTES.length >= 38, `only found ${ROUTES.length} routes`);
  assert.ok(ROUTES.includes("/api/engagements/e1/export") && ROUTES.includes("/workspace/e1") && ROUTES.includes("/api/blue"));
  for (const route of ROUTES) {
    if (route === "/m") continue;
    for (const address of new Set([route, `/m${route}`, route.replace(/^\/api/, "/m/api")])) {
      for (const method of METHODS) {
        if (method === "GET" && SHARED.has(address)) continue;
        const body = ["POST", "PUT", "PATCH", "DELETE"].includes(method) ? { id: uuid(), name: "new", targetType: "web_url", targetValue: "https://x.test", authorizationConfirmed: true } : undefined;
        const { status } = await send(method, address, body);
        assert.ok(status >= 400 && status < 500, `${method} ${address} gave ${status}`);
      }
    }
  }
  assert.deepEqual(workspace.seen, [], "nothing reached the workspace");
});

test("odd addresses are refused", async (t) => {
  const { send, workspace } = await setup(t);
  const odd = [
    "/m/../api/engagements", "/m/%2e%2e/api/engagements", "/m/..%2fapi/engagements", "/m/..%252fapi", "/m//api/engagements", "//m", "/m/", "/M", "/m/api/engagements/",
    "/m/api/engagements/../../api/blue", "/m/api/engagements/e1%2fexport", "/m/api/engagements/e1/./findings", "/m\\api", "/m/api/engagements;x=1", "/m%00", "/m?x=1", "/m#x",
    "/m/api/engagements?x=1", "/m/api/engagements/e1/conversations/not-a-thread", "http://127.0.0.1:3000/api/engagements", "http://box.tail1234.ts.net/m", "*", "m",
    "/_next/static/../../api/engagements", "/_next/static/chunks/%2e%2e/a.js", "/_next/static/chunks/a.map", "/_next/static/chunks/a.js?x=1", "/_next/static/", "/_next/image?url=/x", "/_next/data/x.json",
    "/_next/static/chunks/../a.js", "/_next/static/chunks/..js", "/favicon.ico", "/robots.txt", `/m/api/engagements/${"e".repeat(65)}`, `/${"a".repeat(3000)}`, "/m/api/engagements/é",
    `/m/api/engagements/e1/conversations/${THREAD}?before=%E0%A4%A`, `/m/api/engagements/e1/conversations/${THREAD}?before=a&before=b`, `/m/api/engagements/e1/conversations/${THREAD}?limit=9999`,
  ];
  for (const address of odd) {
    const { status } = await send("GET", address);
    assert.ok(status >= 400 && status < 500, `${address} gave ${status}`);
  }
  assert.deepEqual(workspace.seen, []);
});

test("headers cannot change the method, route, host or identity", async (t) => {
  const { send, workspace, cookie } = await setup(t);
  const attempts: Array<Record<string, string>> = [
    { "x-http-method-override": "DELETE" }, { "x-original-url": "/api/blue" }, { "x-rewrite-url": "/api/blue" }, { "x-forwarded-host": "evil.test" }, { "x-forwarded-for": "127.0.0.1" },
    { "x-middleware-subrequest": "middleware" }, { "rsc": "1", "next-router-state-tree": "x", "next-action": "x" }, { "tailscale-user-login": "kevin@example.com" }, { authorization: "Bearer x" },
  ];
  for (const headers of attempts) {
    workspace.seen.length = 0;
    assert.equal((await send("GET", "/m/api/engagements", undefined, headers)).status, 200);
    assert.deepEqual(workspace.seen.map(({ method, url }) => `${method} ${url}`), ["GET /api/engagements"]);
    for (const name of [...Object.keys(headers), "cookie"]) assert.equal(workspace.seen[0]!.headers[name], undefined, `${name} was passed on`);
    // The same headers without a session are worth nothing.
    assert.equal((await send("GET", "/m/api/engagements", undefined, { ...headers, cookie: null })).status, 401);
  }
  workspace.seen.length = 0;
  for (const host of ["127.0.0.1:3000", "localhost", "evil.test", "box.tail1234.ts.net.evil.test", "box.tail1234.ts.net:444", ""]) {
    assert.ok([400, 421].includes((await send("GET", "/m/api/engagements", undefined, { host })).status), host);
  }
  assert.equal((await send("GET", "/m/api/engagements", undefined, { upgrade: "websocket", connection: "close, upgrade" })).status, 400);
  assert.ok([0, 400, 404, 421].includes((await send("CONNECT", "127.0.0.1:3000")).status));
  assert.equal((await send("GET", "/m/api/engagements", undefined, { cookie: `${cookie}; ${cookie.slice(0, -2)}xx` })).status, 401, "two sessions");
  assert.deepEqual(workspace.seen, []);
});

test("a phone that is not paired gets the page to pair, and nothing else", async (t) => {
  const { send, workspace } = await setup(t);
  const { cookie } = { cookie: `__Host-mirage_remote=${"A".repeat(43)}` };
  for (const headers of [{ cookie: null }, { cookie }, { cookie: "__Host-mirage_remote=" }, { cookie: "x" }]) {
    assert.equal((await send("GET", "/m", undefined, headers)).status, 200);
    assert.deepEqual((await send("GET", "/m/api/session", undefined, headers)).json, { state: "none" });
    workspace.seen.length = 0;
    // Every address gives the same answer, so nothing can be found out by trying.
    const answers = new Set<string>();
    for (const address of ["/m/api/engagements", "/m/api/usage", "/m/api/engagements/e1", "/m/api/engagements/nope", `/m/api/engagements/e1/conversations/${THREAD}`, `/m/api/engagements/e1/conversations/${THREAD}/stream`, "/m/api/other", "/api/engagements", "/"]) {
      const { status, text } = await send("GET", address, undefined, headers);
      answers.add(`${status} ${text}`);
    }
    for (const action of ["message", "answer", "stop", "resume"]) {
      const { status, text } = await send("POST", `/m/api/engagements/e1/conversations/${THREAD}/${action}`, { id: uuid(), text: "x" }, headers);
      answers.add(`${status} ${text}`);
    }
    assert.deepEqual([...answers], ['401 {"error":"This phone is not paired."}']);
    assert.deepEqual(workspace.seen, []);
  }
});

test("a write needs the origin of the app and JSON", async (t) => {
  const { send, workspace } = await setup(t);
  const url = `/m/api/engagements/e1/conversations/${THREAD}/message`;
  const body = { id: uuid(), text: "Go on" };
  for (const origin of [null, "null", "https://evil.test", "http://box.tail1234.ts.net", "https://box.tail1234.ts.net.evil.test", "https://box.tail1234.ts.net:8443", "http://127.0.0.1:3000", ""]) {
    assert.equal((await send("POST", url, body, { origin })).status, 403, String(origin));
    assert.equal((await send("POST", "/m/api/pair", { code: "2222-2222", name: "x" }, { origin })).status, 403, `pair ${origin}`);
  }
  for (const type of [null, "text/plain", "application/x-www-form-urlencoded", "application/jsonp", "text/plain; application/json"]) {
    assert.equal((await send("POST", url, body, { "content-type": type })).status, 415, String(type));
  }
  for (const [text, status] of [["{", 400], ["[]", 400], ["null", 400], ['"x"', 400], [`{"id":"${uuid()}","text":"${"x".repeat(70_000)}"}`, 413]] as const) {
    assert.equal((await send("POST", url, text)).status, status, text.slice(0, 20));
  }
  assert.deepEqual(workspace.writes(), []);
});

test("without an address every request is refused", async (t) => {
  const { store, send } = await setup(t);
  Object.defineProperty(store, "address", { value: null });
  assert.equal((await send("GET", "/m")).status, 421);
});

test("static files come with our own type and headers", async (t) => {
  const { send, workspace } = await setup(t);
  for (const [file, type] of [["chunks/0a~b-c.js", "text/javascript; charset=utf-8"], ["chunks/a.css", "text/css; charset=utf-8"], ["media/geist.0ab~.woff2", "font/woff2"]] as const) {
    const answer = await send("GET", `/_next/static/${file}`, undefined, { cookie: null });
    assert.equal(answer.status, 200, file);
    assert.equal(answer.headers["content-type"], type);
    assert.equal(answer.headers["x-secret"], undefined);
  }
  const page = await send("GET", "/m");
  assert.equal(page.headers["x-secret"], undefined);
  assert.equal(page.headers["set-cookie"], undefined);
  assert.match(page.headers["content-security-policy"] ?? "", /default-src 'self'.*frame-ancestors 'none'/);
  assert.equal(page.headers["x-content-type-options"], "nosniff");
  assert.equal(page.headers["cache-control"], "no-store");
  assert.ok(workspace.seen.every(({ method }) => method === "GET"));
});

test("a workspace that is off gives a clear answer without details", async (t) => {
  const { send, workspace } = await setup(t);
  const off = new Workspace(await closedOrigin());
  await assert.rejects(off.engagements(), /not running/);
  workspace.conversation = null as never;
  const answer = await send("GET", `/m/api/engagements/e1/conversations/${THREAD}`);
  assert.equal(answer.status, 502);
  assert.equal(answer.text.includes(SECRET), false);
});

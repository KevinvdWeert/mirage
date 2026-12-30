import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { statSync } from "node:fs";
import { connect, createServer, type AddressInfo } from "node:net";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { newToken, Store } from "../src/store.ts";
import { folder } from "./helpers.ts";
import { subscription } from "./phone-keys.ts";
import { raw, uuid } from "./setup.ts";
import { standIn } from "./stand-in.ts";

const SRC = path.join(import.meta.dirname, "../src");
const ADDRESS = "https://box.tail1234.ts.net";

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const listening = (port: number) => new Promise<boolean>((resolve) => {
  const socket = connect(port, "127.0.0.1", () => { socket.destroy(); resolve(true); });
  socket.on("error", () => resolve(false));
});

/** The real programs, with their files in a folder of the test. */
async function programs(t: TestContext, extra: Record<string, string> = {}) {
  const home = folder(t);
  const port = await freePort();
  const workspace = await standIn(t);
  const env = { PATH: process.env.PATH, XDG_STATE_HOME: home, REMOTE_PORT: String(port), WORKSPACE_PORT: new URL(workspace.origin).port, ...extra };
  const cli = (...args: string[]) => new Promise<{ code: number; out: string; err: string }>((resolve) => {
    execFile(process.execPath, [path.join(SRC, "cli.ts"), ...args], { env }, (error, out, err) => resolve({ code: error ? Number(error.code) : 0, out, err }));
  });
  const json = async (...args: string[]) => { const { code, out, err } = await cli(...args, "--json"); assert.equal(code, 0, err); return JSON.parse(out) as Record<string, unknown>; };
  async function serve() {
    const child = spawn(process.execPath, [path.join(SRC, "main.ts")], { env, stdio: ["ignore", "pipe", "pipe"] });
    t.after(() => child.kill("SIGKILL"));
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    while (child.exitCode === null && !output.includes("ready")) await Promise.race([once(child.stdout, "data"), once(child, "exit")]);
    return { child, output: () => output };
  }
  return { home, port, cli, json, serve, workspace };
}

test("a phone is paired and removed with commands only", async (t) => {
  const { cli, json, serve, port, home } = await programs(t);
  await json("address", ADDRESS);
  const { child } = await serve();
  assert.equal((await json("status")).running, true);
  assert.equal(statSync(path.join(home, "mirage-remote/control.sock")).mode & 0o777, 0o600);

  const pair = await json("pair") as { code: string; url: string; qr: string[] };
  assert.equal(pair.url, `${ADDRESS}/m`);
  assert.ok(pair.qr.length >= 21 && pair.qr.every((row) => row.length === pair.qr.length && /^[01]+$/.test(row)));
  const ask = (method: string, url: string, headers: string, body = "") => raw(port, `${method} ${url} HTTP/1.1\r\nhost: box.tail1234.ts.net\r\nconnection: close\r\n${headers}content-length: ${body.length}\r\n\r\n${body}`);
  const answer = await ask("POST", "/m/api/pair", `origin: ${ADDRESS}\r\ncontent-type: application/json\r\n`, JSON.stringify({ code: pair.code, name: "Pixel" }));
  const cookie = `cookie: ${answer.headers["set-cookie"]?.split(";")[0]}\r\n`;
  assert.equal((await ask("GET", "/m/api/engagements", cookie)).status, 401);
  assert.equal(((await json("status")).waiting as Array<{ name: string }>)[0]?.name, "Pixel");
  await json("confirm", "Pixel");
  assert.equal((await ask("GET", "/m/api/engagements", cookie)).status, 200);
  assert.match((await cli("status")).out, /Pixel/);
  assert.match((await cli("log")).out, /Pixel\s+paired/);

  await json("remove", "Pixel");
  assert.equal((await ask("GET", "/m/api/engagements", cookie)).status, 401);
  assert.notEqual((await cli("remove", "Pixel")).code, 0);

  child.kill("SIGTERM");
  await once(child, "exit");
  assert.equal(child.exitCode, 0);
  assert.equal(await listening(port), false);
});

test("a phone can also be removed while remote control is off", async (t) => {
  const { cli, json, serve, home } = await programs(t);
  assert.equal((await json("status")).running, false);
  await json("address", ADDRESS);
  const off = await cli("pair");
  assert.notEqual(off.code, 0);
  assert.match(off.err, /mirage remote on/);
  new Store(path.join(home, "mirage-remote")).add("Pixel", newToken().hash);
  await json("remove", "Pixel");
  assert.deepEqual((await json("status")).phones, []);
  const { child } = await serve();
  child.kill("SIGKILL");
  await once(child, "exit");
  assert.equal((await json("status")).running, false, "a socket left by a crash does not count");
  const again = await serve();
  assert.match(again.output(), /ready/);
});

test("the running gateway watches the runs, and says which phones get notifications", async (t) => {
  const { json, cli, serve, home, workspace } = await programs(t);
  await json("address", ADDRESS);
  const store = new Store(path.join(home, "mirage-remote"));
  store.add("Tablet", newToken().hash);
  // The gateway runs for real here, so its notifications go to a closed port and never leave this computer.
  store.setPush(store.add("Pixel", newToken().hash).id, subscription("https://127.0.0.1:1/push").subscription);
  await serve();
  for (let left = 50; left > 0 && !workspace.seen.some(({ url }) => url.endsWith("/approvals")); left--) await new Promise((next) => setTimeout(next, 100));
  assert.ok(workspace.seen.some(({ url }) => url.endsWith("/approvals")));
  assert.deepEqual(((await json("status")).phones as Array<{ name: string; notifications: boolean }>).map(({ name, notifications }) => [name, notifications]), [["Tablet", false], ["Pixel", true]]);
  assert.match((await cli("status")).out, /Pixel.*notifications on/);
});

test("pairing needs an address first", async (t) => {
  const { cli, serve } = await programs(t);
  await serve();
  const { code, err } = await cli("pair");
  assert.notEqual(code, 0);
  assert.match(err, /mirage remote address/);
  assert.notEqual((await cli("address", "http://box.test")).code, 0);
  assert.notEqual((await cli("nonsense")).code, 0);
  assert.notEqual((await cli("confirm", uuid())).code, 0);
});

test("a second gateway does not take over from the first", async (t) => {
  const { json, serve } = await programs(t);
  await serve();
  const { child, output } = await serve();
  assert.equal(child.exitCode, 2);
  assert.match(output(), /in use/);
  assert.equal((await json("status")).running, true);
});

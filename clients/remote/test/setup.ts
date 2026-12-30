import { connect } from "node:net";
import path from "node:path";
import type { TestContext } from "node:test";
import { Gateway } from "../src/gateway.ts";
import { Journal } from "../src/journal.ts";
import { Pairing } from "../src/pairing.ts";
import { Push } from "../src/push.ts";
import { Queue } from "../src/queue.ts";
import { newToken, Store } from "../src/store.ts";
import { Workspace } from "../src/workspace.ts";
import { clock, closedOrigin, folder } from "./helpers.ts";
import { standIn } from "./stand-in.ts";

export const ADDRESS = "https://box.tail1234.ts.net";
export const HOST = "box.tail1234.ts.net";
export const COOKIE = "__Host-mirage_remote";
export const uuid = () => crypto.randomUUID();

/** A gateway in front of the stand-in, with one paired phone. */
export async function setup(t: TestContext, { workspaceOff = false } = {}) {
  const workspace = await standIn(t);
  const now = clock(Date.now());
  const dir = folder(t);
  const store = new Store(dir, now);
  store.setAddress(ADDRESS);
  const pairing = new Pairing(now);
  const push = new Push(dir, { now, fetch: async () => { throw new Error("a test never calls a push service"); } });
  const client = new Workspace(workspaceOff ? await closedOrigin() : workspace.origin);
  const queue = new Queue({ store, workspace: client, file: path.join(dir, "queue.json"), now });
  const gateway = new Gateway({ store, pairing, queue, journal: new Journal(path.join(dir, "writes.jsonl"), now), workspace: client, pushKey: push.publicKey, now });
  const port = await gateway.listen(0);
  t.after(() => gateway.close());
  const token = newToken();
  const phone = store.add("Pixel", token.hash);
  const cookie = `${COOKIE}=${token.value}`;

  /** What a browser on the phone sends; `headers` can break it. A null leaves one out. */
  async function send(method: string, url: string, body?: unknown, headers: Record<string, string | null> = {}) {
    const all: Record<string, string | null> = {
      host: HOST, cookie, connection: "close", ...(body !== undefined && { origin: ADDRESS, "content-type": "application/json" }), ...headers,
    };
    const text = body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body);
    const head = Object.entries(all).filter(([, value]) => value !== null).map(([name, value]) => `${name}: ${value}`);
    if (text) head.push(`content-length: ${Buffer.byteLength(text)}`);
    return raw(port, `${method} ${url} HTTP/1.1\r\n${head.join("\r\n")}\r\n\r\n${text}`);
  }
  return { workspace, client, push, now, store, pairing, queue, gateway, port, phone, cookie, send, dir };
}

export interface Answer { status: number; headers: Record<string, string>; text: string; json: Record<string, unknown> }

/** Over a bare socket, because fetch repairs the addresses and headers to test. */
export function raw(port: number, request: string): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1", () => socket.write(request));
    const chunks: Buffer[] = [];
    socket.on("data", (chunk: Buffer) => chunks.push(chunk));
    socket.setTimeout(8000, () => socket.destroy(new Error(`no answer to ${request.slice(0, 80)}`)));
    socket.on("error", reject);
    socket.on("close", () => {
      const all = Buffer.concat(chunks).toString();
      const split = all.indexOf("\r\n\r\n");
      const [first = "", ...lines] = all.slice(0, split).split("\r\n");
      const headers = Object.fromEntries(lines.map((line) => { const at = line.indexOf(":"); return [line.slice(0, at).toLowerCase(), line.slice(at + 1).trim()]; }));
      const text = all.slice(split + 4);
      let json: Record<string, unknown> = {};
      try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* Not every answer is JSON. */ }
      resolve({ status: Number(first.split(" ")[1] ?? 0), headers, text, json });
    });
  });
}

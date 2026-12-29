import { chmodSync, rmSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import path from "node:path";
import qrcode from "qrcode-generator";
import type { Gateway } from "./gateway.ts";
import type { Pairing } from "./pairing.ts";
import type { Store } from "./store.ts";

export interface Phone { id: string; name: string; pairedAt: number; lastUsed: number; notifications: boolean; passkey: boolean }
export interface Status {
  running: boolean;
  /** What a phone opens, or null while the address is not set. */
  url: string | null;
  codeExpiresAt: number | null;
  waiting: Array<{ id: string; name: string; expiresAt: number }>;
  phones: Phone[];
}
export interface Code { code: string; expiresAt: number; url: string; /** Rows of 0 and 1. */ qr: string[] }
export type Answer = Status | Code;

const OFF = "Remote control is off. Turn it on with: mirage remote on";
const NO_ADDRESS = "Set the address of this computer first: mirage remote address https://NAME.TAILNET.ts.net";

function qrRows(text: string): string[] {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  const size = code.getModuleCount();
  return Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, column) => (code.isDark(row, column) ? "1" : "0")).join(""));
}

/** Phones are chosen by id, or by name when that is clear. */
function choose<T extends { id: string; name: string }>(entries: T[], value: string): T {
  const found = entries.filter(({ id }) => id === value);
  const named = found.length ? found : entries.filter(({ name }) => name === value);
  if (named.length > 1) throw new Error(`More than one phone is called ${value}. Use the id from: mirage remote status`);
  if (!named[0]) throw new Error(`There is no phone ${value}.`);
  return named[0];
}

/** What the person at the computer can ask. Without `live` the gateway is off. */
export function answer(store: Store, live: { pairing: Pairing; gateway: Gateway } | null, command: string, value: string): Answer {
  const running = () => { if (!live) throw new Error(OFF); return live; };
  const url = store.address && `${store.address}/m`;
  switch (command) {
    case "status": break;
    case "address": store.setAddress(value); break;
    case "pair": {
      const { pairing } = running();
      if (!url) throw new Error(NO_ADDRESS);
      return { ...pairing.open(), url, qr: qrRows(url) };
    }
    case "confirm": running().gateway.confirm(choose(running().pairing.waiting(), value).id); break;
    case "refuse": running().pairing.take(choose(running().pairing.waiting(), value).id); break;
    case "remove": {
      const { id } = choose(store.devices(), value);
      if (live) live.gateway.remove(id);
      else store.remove(id);
      break;
    }
    default: throw new Error(`Unknown command: ${command}`);
  }
  return {
    running: live !== null, url: store.address && `${store.address}/m`, codeExpiresAt: live?.pairing.codeExpiresAt() ?? null,
    waiting: live?.pairing.waiting().map(({ id, name, expiresAt }) => ({ id, name, expiresAt })) ?? [],
    phones: store.devices().map(({ id, name, pairedAt, lastUsed, push, passkey }) => ({ id, name, pairedAt, lastUsed, notifications: push !== undefined, passkey: passkey !== undefined })),
  };
}

export const socketPath = (dir: string) => path.join(dir, "control.sock");

/** Take commands on a socket file that only this user can open; never on a port. */
export async function listenControl(store: Store, pairing: Pairing, gateway: Gateway): Promise<Server> {
  const file = socketPath(store.dir);
  const server = createServer((incoming, response) => {
    let text = "";
    incoming.on("data", (chunk) => { text += chunk; });
    incoming.on("end", () => {
      let body: object;
      try {
        const { command, value } = JSON.parse(text) as { command: string; value: string };
        body = { result: answer(store, { pairing, gateway }, command, value) };
      } catch (error) {
        body = { error: error instanceof Error ? error.message : "Failed." };
      }
      response.end(JSON.stringify(body));
    });
  });
  // The gateway already has its port, so a socket that is still here is from a crash.
  rmSync(file, { force: true });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(file, resolve); });
  chmodSync(file, 0o600);
  return server;
}

/** Ask the running gateway; null when there is none. */
export function askGateway(dir: string, command: string, value: string): Promise<Answer | null> {
  return new Promise((resolve, reject) => {
    const call = request({ socketPath: socketPath(dir), method: "POST", timeout: 10_000 }, (response) => {
      let text = "";
      response.on("data", (chunk) => { text += chunk; });
      response.on("end", () => {
        const { result, error } = JSON.parse(text) as { result?: Answer; error?: string };
        if (result) resolve(result);
        else reject(new Error(error));
      });
    });
    call.on("timeout", () => call.destroy(new Error("The gateway does not answer.")));
    call.on("error", (error: NodeJS.ErrnoException) => (error.code === "ENOENT" || error.code === "ECONNREFUSED" ? resolve(null) : reject(error)));
    call.end(JSON.stringify({ command, value }));
  });
}

export function stateDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(env.XDG_STATE_HOME || path.join(env.HOME ?? "", ".local", "state"), "mirage-remote");
}

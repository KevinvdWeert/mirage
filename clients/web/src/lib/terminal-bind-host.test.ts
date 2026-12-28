import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { connect, createServer } from "node:net";
import { networkInterfaces } from "node:os";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SERVER = fileURLToPath(new URL("../../server/terminal-server.ts", import.meta.url));
const externalAddress = Object.values(networkInterfaces())
  .flat()
  .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address;

async function freePort(): Promise<number> {
  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const address = reservation.address();
  if (!address || typeof address === "string") throw new Error("Missing port");
  reservation.close();
  await once(reservation, "close");
  return address.port;
}

function reachable(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port, timeout: 2000 });
    const finish = (result: boolean) => { socket.destroy(); resolve(result); };
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
    socket.once("timeout", () => finish(false));
  });
}

async function withServer(host: string | undefined, run: (port: number) => Promise<void>): Promise<void> {
  const port = await freePort();
  const env: NodeJS.ProcessEnv = { ...process.env, TERMINAL_PORT: String(port) };
  delete env.TERMINAL_HOST;
  if (host) env.TERMINAL_HOST = host;
  const child = spawn(process.execPath, ["--import", "tsx", SERVER], { env, stdio: "ignore" });
  const exited = once(child, "exit");
  try {
    const deadline = Date.now() + 15_000;
    while (!(await reachable("127.0.0.1", port))) {
      if (Date.now() > deadline) throw new Error("Terminal server did not start");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await run(port);
  } finally {
    child.kill("SIGTERM");
    await exited;
  }
}

test("terminal server is loopback-only unless a bind host is configured", { skip: !externalAddress }, async () => {
  await withServer(undefined, async (port) => {
    assert.equal(await reachable(externalAddress!, port), false);
  });
});

test("TERMINAL_HOST lets the container listen on every interface", { skip: !externalAddress }, async () => {
  await withServer("0.0.0.0", async (port) => {
    assert.equal(await reachable(externalAddress!, port), true);
  });
});

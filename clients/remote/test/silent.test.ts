import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import type { Refusal } from "../src/refusal.ts";
import { Workspace } from "../src/workspace.ts";

async function workspace(t: TestContext, status: number | null, readMs?: number) {
  const server = createServer((_, response) => { if (status !== null) { response.writeHead(status, { "content-type": "application/json" }); response.end('{"error":"details for the log"}'); } });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return new Workspace(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, readMs);
}
const says = (message: RegExp) => (error: Refusal) => error.status === 502 && message.test(error.message);

test("a phone hears that Mirage is silent before it gives up on the connection itself", async (t) => {
  const client = await workspace(t, null, 50);
  await assert.rejects(client.engagements(), says(/^Mirage on the computer does not answer\./));
});

test("agents that crashed are not a problem of the connection", async (t) => {
  await assert.rejects((await workspace(t, 502)).conversations("e1"), says(/^The agents on the computer do not answer\./));
  await assert.rejects((await workspace(t, 500)).conversations("e1"), says(/^The workspace could not do this\./));
});

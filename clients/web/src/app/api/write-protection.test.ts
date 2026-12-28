import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { NextRequest } from "next/server";

const API = __dirname;
const WRITES = ["POST", "PUT", "PATCH", "DELETE"] as const;
const params = Promise.resolve({ id: "e1", name: "e1", threadId: "t1", path: ["x"] });

test("every write action refuses requests from another website", async () => {
  const files = (await readdir(API, { recursive: true })).filter((file) => path.basename(file) === "route.ts");
  const checked: string[] = [];
  for (const file of files) {
    const source = await readFile(path.join(API, file), "utf-8");
    if (!WRITES.some((method) => new RegExp(`export (async function|const) ${method}\\b`).test(source))) continue;
    const route = await import(path.join(API, file)) as Record<string, ((req: NextRequest, context: unknown) => Promise<Response>) | undefined>;
    for (const method of WRITES) {
      const handler = route[method];
      if (!handler) continue;
      const send = (headers: Record<string, string>) =>
        handler(new NextRequest("http://localhost:3000/api", { method, headers, body: "{}" }), { params });
      assert.equal((await send({ origin: "https://evil.example", "content-type": "application/json" })).status, 403, `${method} ${file}`);
      assert.equal((await send({ "content-type": "application/json" })).status, 403, `${method} ${file} without origin`);
      assert.equal((await send({ origin: "http://localhost:3000", "content-type": "text/plain" })).status, 415, `${method} ${file} as text`);
      checked.push(`${method} ${file}`);
    }
  }
  assert.ok(checked.length >= 6, `only checked ${checked.join(", ")}`);
});

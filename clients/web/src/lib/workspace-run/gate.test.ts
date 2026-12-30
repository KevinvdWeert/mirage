import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { assertOpenQuestion, assertWriteRequest, GateError, readRuntime, readRuntimeBinding, readScope, runtimeWorkspacePath } from "./gate";

const refused = (status: number) => (error: unknown) => error instanceof GateError && error.status === status;

test("the mounted engagement is read from the running backend, not from stale configuration", async () => {
  const env = { MIRAGE_LANGGRAPH_CONTAINER: "langgraph", MIRAGE_RUNTIME_ENGAGEMENT: "stale" };
  let current = "alpha";
  const inspect = async () => `PATH=/bin\nMIRAGE_RUNTIME_ENGAGEMENT=${current}\n`;
  assert.deepEqual(await readRuntimeBinding(env, inspect), { kind: "bound", engagement: "alpha" });
  current = "beta";
  assert.deepEqual(await readRuntimeBinding(env, inspect), { kind: "bound", engagement: "beta" });
});

test("a run is refused for an engagement the backend has not mounted", () => {
  const binding = { kind: "bound", engagement: "alpha" } as const;
  assert.equal(runtimeWorkspacePath(binding, "alpha"), "/workspace");
  assert.throws(() => runtimeWorkspacePath(binding, "beta"), refused(409));
});

test("a backend that serves every engagement uses one directory per engagement", async () => {
  const binding = await readRuntimeBinding({ MIRAGE_RUNTIME_ENGAGEMENT: "" });
  assert.equal(runtimeWorkspacePath(binding, "alpha"), "/workspace/alpha");
});

test("a backend that cannot be identified refuses runs", async () => {
  const stopped = await readRuntimeBinding({ MIRAGE_LANGGRAPH_CONTAINER: "langgraph" }, async () => { throw new Error("down"); });
  const silent = await readRuntimeBinding({ MIRAGE_LANGGRAPH_CONTAINER: "langgraph" }, async () => "PATH=/bin\n");
  for (const binding of [stopped, silent, await readRuntimeBinding({})]) {
    assert.throws(() => runtimeWorkspacePath(binding, "alpha"), refused(409));
  }
});

test("only JSON requests from the dashboard itself may change anything", () => {
  const env = { WEB_PORT: "3000" };
  const headers = (origin: string | null, type = "application/json") =>
    new Headers({ ...(origin ? { origin } : {}), "content-type": type });
  assert.doesNotThrow(() => assertWriteRequest(headers("http://localhost:3000"), env));
  assert.doesNotThrow(() => assertWriteRequest(headers("http://127.0.0.1:3000", "application/json; charset=utf-8"), env));
  assert.throws(() => assertWriteRequest(headers("https://evil.example"), env), refused(403));
  assert.throws(() => assertWriteRequest(headers("http://localhost:4000"), env), refused(403));
  assert.throws(() => assertWriteRequest(headers(null), env), refused(403));
  assert.throws(() => assertWriteRequest(headers("http://localhost:3000", "text/plain"), env), refused(415));
});

test("scope is ready only with an enforced machine block in a regular file", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "scope-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const engagement = async (name: string, roe?: unknown) => {
    const dir = path.join(root, name);
    await mkdir(path.join(dir, "plan"), { recursive: true });
    if (roe !== undefined) await writeFile(path.join(dir, "plan", "roe.json"), JSON.stringify(roe));
    return dir;
  };
  const good = await engagement("good", {
    in_scope: [{ target: "app.test" }],
    machine_enforcement: { in_scope: ["app.test"] },
  });
  assert.deepEqual(await readScope(good), { ready: true, target: "app.test" });
  assert.equal((await readScope(await engagement("missing"))).ready, false);
  assert.equal((await readScope(await engagement("legacy", { in_scope: [{ target: "app.test" }] }))).ready, false);

  const linkedFile = await engagement("linked-file");
  await symlink(path.join(good, "plan", "roe.json"), path.join(linkedFile, "plan", "roe.json"));
  assert.equal((await readScope(linkedFile)).ready, false);
  await mkdir(path.join(root, "linked-dir"));
  await symlink(path.join(good, "plan"), path.join(root, "linked-dir", "plan"));
  assert.equal((await readScope(path.join(root, "linked-dir"))).ready, false);
});

test("an answer is refused when another question is open", () => {
  const question = { id: "call-2", header: "", question: "Which port?", options: [], multiSelect: false, allowOther: true };
  assertOpenQuestion(question, "call-2");
  assertOpenQuestion(question, undefined);
  assert.throws(() => assertOpenQuestion(question, "call-1"), (error) => error instanceof GateError && error.status === 409);
  assert.throws(() => assertOpenQuestion(question, 5), GateError);
  assert.throws(() => assertOpenQuestion(null, "call-2"), GateError);
  assert.throws(() => assertOpenQuestion(null, undefined), GateError);
});

test("the backend says whether its agents ask before a risky action", async () => {
  const asks = async (value: string) => (await readRuntime({ MIRAGE_LANGGRAPH_CONTAINER: "langgraph" }, async () => `MIRAGE_RUNTIME_ENGAGEMENT=alpha\n${value}\n`)).asks;
  for (const on of ["1", "true", " Yes "]) assert.equal(await asks(`MIRAGE_HITL__ENABLED=${on}`), true, on);
  for (const off of ["", "0", "False", "no", "off"]) assert.equal(await asks(`MIRAGE_HITL__ENABLED=${off}`), false, off);
  assert.equal(await asks("PATH=/bin"), false);
  assert.equal((await readRuntime({})).asks, false);
});

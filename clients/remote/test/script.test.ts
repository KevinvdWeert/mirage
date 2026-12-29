import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { folder } from "./helpers.ts";

const COMMAND = path.join(import.meta.dirname, "../../../scripts/mirage");

/** The real command, with a systemd that only writes down what it is asked. */
function mirage(t: TestContext, { workspace, remote }: { workspace: "active" | "failed" | "gone"; remote: boolean }) {
  const dir = folder(t);
  const log = path.join(dir, "log");
  const fake = (name: string, text: string) => { writeFileSync(path.join(dir, name), `#!/bin/sh\necho "${name} $*" >> ${log}\n${text}`); chmodSync(path.join(dir, name), 0o755); };
  fake("systemctl", `case "$*" in
    *is-enabled*mirage-test-remote*) exit ${remote ? 0 : 1} ;;
    *is-active*mirage-test-remote*) exit 3 ;;
    *is-active*) exit ${workspace === "active" ? 0 : 3} ;;
    *is-failed*) exit ${workspace === "failed" ? 0 : 1} ;;
  esac\n`);
  for (const name of ["systemd-run", "docker", "mirage-launcher"]) fake(name, "exit 1\n");
  return (...args: string[]) => {
    const { status, stdout } = spawnSync(COMMAND, args, { env: { PATH: `${dir}:${process.env.PATH}`, HOME: dir, MIRAGE_REMOTE_UNIT: "mirage-test-remote" }, encoding: "utf8" });
    return { status, stdout, stopped: existsSync(log) && /systemctl .*\bstop\b/.test(readFileSync(log, "utf8")) };
  };
}

test("closing the app leaves the workspace on while remote control is on", (t) => {
  const { status, stdout, stopped } = mirage(t, { workspace: "active", remote: true })("stop", "--app-closed");
  assert.deepEqual([status, stopped], [0, false]);
  assert.match(stdout, /keeps running/);
});

test("without remote control, closing the app stops the workspace", (t) => {
  assert.deepEqual(mirage(t, { workspace: "active", remote: false })("stop", "--app-closed").stopped, true);
});

test("somebody who stops the workspace by hand gets that, also with remote control on", (t) => {
  assert.equal(mirage(t, { workspace: "active", remote: true })("stop", "--workspace").stopped, true);
});

test("a crash is told apart from a stop", (t) => {
  assert.equal(mirage(t, { workspace: "failed", remote: true })("crashed").status, 0);
  assert.notEqual(mirage(t, { workspace: "gone", remote: true })("crashed").status, 0);
  assert.notEqual(mirage(t, { workspace: "active", remote: true })("crashed").status, 0);
});

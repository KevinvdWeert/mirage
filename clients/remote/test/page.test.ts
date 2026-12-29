import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { setup } from "./setup.ts";
import { SECRET } from "./stand-in.ts";

const scriptsAllowedBy = (policy: string | undefined) => /script-src ([^;]*)/.exec(policy ?? "")?.[1];
const hashOf = (script: string) => `'sha256-${createHash("sha256").update(script).digest("base64")}'`;

test("the page may run its own inline scripts and no others", async (t) => {
  const { send, workspace } = await setup(t);
  const inline = ["self.__next_f=[]", "\n  console.log(\"é < b\")\n"];
  workspace.page = `<script src="/_next/static/chunks/a.js" async=""></script><script>${inline[0]}</script><p onclick="x()">x</p><script id="b">${inline[1]}</script>`;
  const page = await send("GET", "/m", undefined, { cookie: null });
  assert.equal(page.status, 200);
  assert.equal(scriptsAllowedBy(page.headers["content-security-policy"]), `'self' ${inline.map(hashOf).join(" ")}`);
  assert.doesNotMatch(scriptsAllowedBy(page.headers["content-security-policy"])!, /unsafe/);
});

test("the files that make the page an app are open, because the app is installed before pairing", async (t) => {
  const { send } = await setup(t);
  for (const [file, type] of [["manifest.webmanifest", "application/manifest+json"], ["sw.js", "text/javascript; charset=utf-8"], ["icon-180.png", "image/png"], ["icon-192.png", "image/png"], ["icon-512.png", "image/png"], ["scene.webp", "image/webp"]]) {
    const answer = await send("GET", `/m/${file}`, undefined, { cookie: null });
    assert.deepEqual([answer.status, answer.headers["content-type"], answer.text], [200, type, "file"], file);
    assert.equal(JSON.stringify(answer.headers).includes(SECRET), false);
  }
  for (const url of ["/m/other.js", "/m/sw.js?x=1", "/m/sw.js/", "/m/icon-1.png", "/m/scene", "/m/constructor", "/scenes/midnight-lake.webp"]) assert.equal((await send("GET", url, undefined, { cookie: null })).status, 401, url);
  assert.equal((await send("POST", "/m/sw.js", {}, { cookie: null })).status, 401);
});

test("the service worker covers the page, is never kept, and may only reach this gateway", async (t) => {
  const { headers } = await (await setup(t)).send("GET", "/m/sw.js");
  assert.equal(headers["service-worker-allowed"], "/m");
  assert.equal(headers["cache-control"], "no-store");
  assert.equal(headers["content-security-policy"], "default-src 'none'; connect-src 'self'; img-src 'self'; frame-ancestors 'none'");
});

test("a page instead of raw data tells that the workspace is off", async (t) => {
  const { send, store } = await setup(t, { workspaceOff: true });
  assert.ok(store.address);
  const page = await send("GET", "/m", undefined, { cookie: null });
  assert.equal(page.status, 503);
  assert.match(page.headers["content-type"]!, /^text\/html/);
  assert.match(page.text, /Mirage is not running on the computer\./);
  assert.match(page.text, /<a href="\/m">Try again<\/a>/);
  assert.equal(scriptsAllowedBy(page.headers["content-security-policy"]), "'none'");
  assert.equal((await send("GET", "/m/api/engagements")).headers["content-type"], "application/json");
});

test("an objective names the findings it led to, and no other files", async (t) => {
  const { send } = await setup(t);
  const [objective] = (await send("GET", "/m/api/engagements/e1/plan")).json.objectives as Array<{ evidence: string[] }>;
  assert.deepEqual(objective!.evidence, ["/findings/FIND-001.md"]);
});

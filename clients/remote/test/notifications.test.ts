import assert from "node:assert/strict";
import { test } from "node:test";
import { subscription } from "./phone-keys.ts";
import { setup, uuid } from "./setup.ts";

const PATH = "/m/api/notifications";

test("a phone turns notifications on and off for itself", async (t) => {
  const { send, store, phone, push } = await setup(t);
  const { subscription: mine } = subscription();
  assert.deepEqual((await send("GET", PATH)).json, { key: push.publicKey, endpoint: null });
  assert.equal((await send("POST", PATH, { id: uuid(), ...mine })).status, 200);
  assert.deepEqual((await send("GET", PATH)).json, { key: push.publicKey, endpoint: mine.endpoint });
  assert.deepEqual(store.devices()[0]!.push, mine);
  assert.equal((await send("POST", `${PATH}/off`, { id: uuid() })).status, 200);
  assert.equal(store.devices()[0]!.push, undefined);
  assert.deepEqual(store.readLog().map(({ phone: name, action }) => [name, action]), [[phone.name, "turn notifications on"], [phone.name, "turn notifications off"]]);
});

test("the gateway keeps no address outside the push services", async (t) => {
  const { send, store } = await setup(t);
  const { subscription: mine } = subscription();
  for (const change of [{ endpoint: "https://127.0.0.1:3000/api/blue" }, { endpoint: "http://fcm.googleapis.com/x" }, { auth: "x" }, { p256dh: null }]) {
    assert.equal((await send("POST", PATH, { id: uuid(), ...mine, ...change })).status, 400);
  }
  assert.equal((await send("POST", PATH, { id: uuid(), ...mine, extra: 1 })).status, 400);
  assert.equal(store.devices()[0]!.push, undefined);
});

test("only a paired phone and our own page can change notifications", async (t) => {
  const { send, store } = await setup(t);
  const { subscription: mine } = subscription();
  assert.equal((await send("GET", PATH, undefined, { cookie: null })).status, 401);
  for (const path of [PATH, `${PATH}/off`]) {
    const body = path === PATH ? { id: uuid(), ...mine } : { id: uuid() };
    assert.equal((await send("POST", path, body, { cookie: null })).status, 401);
    assert.equal((await send("POST", path, body, { origin: "https://evil.test" })).status, 403);
  }
  assert.equal(store.devices()[0]!.push, undefined);
});

test("removing a phone deletes its notification address", async (t) => {
  const { send, gateway, phone, dir } = await setup(t);
  const { subscription: mine } = subscription();
  assert.equal((await send("POST", PATH, { id: uuid(), ...mine })).status, 200);
  gateway.remove(phone.id);
  const { readdirSync, readFileSync } = await import("node:fs");
  for (const file of readdirSync(dir)) assert.ok(!readFileSync(`${dir}/${file}`, "utf8").includes(mine.auth), file);
});

test("a phone that is paired again is not told twice", async (t) => {
  const { send, store } = await setup(t);
  const { subscription: mine } = subscription();
  const old = store.add("Same phone, earlier", "x");
  store.setPush(old.id, mine);
  await send("POST", PATH, { id: uuid(), ...mine });
  assert.equal(store.devices().filter(({ push }) => push).length, 1);
});

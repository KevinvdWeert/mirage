import assert from "node:assert/strict";
import { chmodSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { newToken, Store } from "../src/store.ts";
import { clock, DAY, folder, MINUTE } from "./helpers.ts";

test("a phone is recognised by its token, also after a restart", (t) => {
  const dir = folder(t);
  const token = newToken();
  const device = new Store(dir).add("Pixel", token.hash);
  assert.equal(new Store(dir).find(token.value)?.id, device.id);
  assert.equal(new Store(dir).find(newToken().value), null);
});

test("the files hold a hash of the token and only this user can read them", (t) => {
  const dir = folder(t);
  chmodSync(dir, 0o755);
  const token = newToken();
  new Store(dir).add("Pixel", token.hash);
  const file = path.join(dir, "state.json");
  assert.equal(readFileSync(file, "utf8").includes(token.value), false);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
});

test("a phone loses access after 30 days without use, and use extends it", (t) => {
  const dir = folder(t);
  const now = clock();
  const token = newToken();
  const store = new Store(dir, now);
  store.add("Pixel", token.hash);
  now.at += 29 * DAY;
  assert.ok(store.find(token.value));
  now.at += 29 * DAY;
  assert.ok(new Store(dir, now).find(token.value), "the last use was saved");
  now.at += 30 * DAY + MINUTE;
  assert.equal(store.find(token.value), null);
  assert.deepEqual(store.devices(), []);
});

test("a removed phone is gone, also after a restart", (t) => {
  const dir = folder(t);
  const token = newToken();
  const store = new Store(dir);
  const { id } = store.add("Pixel", token.hash);
  assert.equal(store.remove(id), true);
  assert.equal(store.remove(id), false);
  assert.equal(store.find(token.value), null);
  assert.equal(new Store(dir).find(token.value), null);
});

test("a damaged file stops the gateway instead of forgetting who is paired", (t) => {
  const dir = folder(t);
  writeFileSync(path.join(dir, "state.json"), "{");
  assert.throws(() => new Store(dir), /state\.json/);
});

test("the address is one https site, or this computer for a test", (t) => {
  const store = new Store(folder(t));
  assert.equal(store.address, null);
  store.setAddress("https://box.tail1234.ts.net/");
  assert.equal(store.address, "https://box.tail1234.ts.net");
  store.setAddress("http://127.0.0.1:3100");
  for (const value of ["http://box.tail1234.ts.net", "https://a@box.ts.net", "https://box.ts.net/m", "https://box.ts.net/?x=1", "ftp://box", "box", ""]) {
    assert.throws(() => store.setAddress(value), /address/i, value);
  }
  assert.equal(store.address, "http://127.0.0.1:3100");
});

test("the log has the time, phone and action, and nothing else", (t) => {
  const dir = folder(t);
  const now = clock();
  const store = new Store(dir, now);
  store.log("Pixel", "send instruction");
  assert.deepEqual(store.readLog(), [{ time: "2026-12-29T12:00:00.000Z", phone: "Pixel", action: "send instruction" }]);
  assert.equal(statSync(path.join(dir, "actions.jsonl")).mode & 0o777, 0o600);
});

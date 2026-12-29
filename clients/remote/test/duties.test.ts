import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { Awake, type Power, readPower } from "../src/awake.ts";
import { Keeper } from "../src/keeper.ts";
import { clock, folder, MINUTE } from "./helpers.ts";

function supplies(t: TestContext, all: Record<string, Record<string, string>>): string {
  const dir = folder(t);
  for (const [name, files] of Object.entries(all)) {
    mkdirSync(path.join(dir, name));
    for (const [file, value] of Object.entries(files)) writeFileSync(path.join(dir, name, file), `${value}\n`);
  }
  return dir;
}

test("the power supply is read from the system", (t) => {
  const mains = (online: string) => ({ type: "Mains", online });
  const battery = (capacity: string) => ({ type: "Battery", capacity });
  assert.deepEqual(readPower(supplies(t, { ACAD: mains("1"), BAT1: battery("5") })), { mains: true, low: false });
  assert.deepEqual(readPower(supplies(t, { ACAD: mains("0"), BAT1: battery("60") })), { mains: false, low: false });
  assert.deepEqual(readPower(supplies(t, { ACAD: mains("0"), BAT1: battery("9") })), { mains: false, low: true });
  assert.deepEqual(readPower(supplies(t, { BAT1: battery("80"), usb: { type: "USB", online: "1" } })), { mains: true, low: false });
  assert.deepEqual(readPower(supplies(t, { mouse: { type: "Battery", capacity: "5", scope: "Device" } })), { mains: true, low: false }, "a computer without a battery");
  assert.deepEqual(readPower("/does/not/exist"), { mains: true, low: false });
});

function awakeWith(now = clock()) {
  const power: Power = { mains: true, low: false };
  const locks: Array<{ what: string; lock: EventEmitter & { release: () => void }; released: boolean }> = [];
  const awake = new Awake({ now, power: () => power, inhibit: (what) => {
    const entry = { what, released: false, lock: Object.assign(new EventEmitter(), { release: () => { entry.released = true; } }) };
    locks.push(entry);
    return entry.lock;
  } });
  return { awake, power, locks, now, held: () => locks.filter(({ released }) => !released).map(({ what }) => what) };
}

test("the computer stays awake during a run, and only then", () => {
  const { awake, locks, held } = awakeWith();
  awake.set(false);
  assert.deepEqual(locks, []);
  awake.set(true); awake.set(true);
  assert.deepEqual(held(), ["sleep:handle-lid-switch"]);
  assert.equal(locks.length, 1);
  awake.set(false);
  assert.deepEqual(held(), []);
  awake.set(true); awake.close();
  assert.deepEqual(held(), []);
});

test("on its battery a closed laptop may sleep, and an almost empty one always may", () => {
  const { awake, power, held } = awakeWith();
  power.mains = false; awake.set(true);
  assert.deepEqual(held(), ["sleep"]);
  power.low = true; awake.set(true);
  assert.deepEqual(held(), []);
  Object.assign(power, { mains: true, low: false }); awake.set(true);
  assert.deepEqual(held(), ["sleep:handle-lid-switch"]);
});

test("a computer that does not allow it is asked again after a while, not all the time", (t) => {
  const errors = t.mock.method(console, "error", () => {});
  const { awake, locks, now } = awakeWith();
  awake.set(true);
  locks[0]!.lock.emit("end"); awake.set(true); awake.set(true);
  assert.equal(locks.length, 1);
  now.at += 6 * MINUTE; awake.set(true);
  assert.equal(locks.length, 2);
  locks[1]!.lock.emit("end");
  assert.equal(errors.mock.callCount(), 1, "said once");
});

function keeperWith() {
  const now = clock();
  const calls: string[] = [];
  const state = { crashed: true };
  const keeper = new Keeper(async (args) => { calls.push(args.join(" ")); return args[0] === "crashed" ? state.crashed : false; }, now);
  return { keeper, calls, state, now, starts: () => calls.filter((call) => call === "--no-open").length };
}

test("the workspace is started when remote control comes on, with more time between attempts", async () => {
  const { keeper, starts, now } = keeperWith();
  await keeper.check(false); await keeper.check(false);
  assert.equal(starts(), 1);
  now.at += MINUTE; await keeper.check(false);
  assert.equal(starts(), 2);
  now.at += MINUTE / 2; await keeper.check(false);
  assert.equal(starts(), 2);
  now.at += 6 * MINUTE; await keeper.check(false);
  assert.equal(starts(), 3);
});

test("a workspace that crashed comes back, and one that somebody stopped does not", async () => {
  const { keeper, starts, state, now } = keeperWith();
  await keeper.check(true);
  await keeper.check(false);
  assert.equal(starts(), 1);
  await keeper.check(true);
  state.crashed = false; await keeper.check(false);
  now.at += 60 * MINUTE; await keeper.check(false);
  assert.equal(starts(), 1);
  await keeper.check(true); state.crashed = true; await keeper.check(false);
  assert.equal(starts(), 2, "after it was started again by hand");
});

test("one start at a time", async () => {
  let done = (_: boolean) => {};
  let starts = 0;
  const now = clock();
  const keeper = new Keeper((args) => { if (args[0] === "--no-open") starts += 1; return new Promise((resolve) => { done = resolve; }); }, now);
  void keeper.check(false); now.at += 60 * MINUTE; await keeper.check(false);
  assert.equal(starts, 1);
  done(true);
});

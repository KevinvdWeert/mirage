import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanName, Pairing } from "../src/pairing.ts";
import { hashToken } from "../src/store.ts";
import { clock, MINUTE } from "./helpers.ts";

const wrong = (code: string) => code.replace(/^./, (first) => (first === "2" ? "3" : "2"));

test("a code is random and easy to type", () => {
  const codes = new Set(Array.from({ length: 200 }, () => new Pairing().open().code));
  assert.equal(codes.size, 200);
  for (const code of codes) assert.match(code, /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
});

test("the right code makes a waiting phone, not a paired one", () => {
  const pairing = new Pairing();
  const { code } = pairing.open();
  const token = pairing.redeem(code.toLowerCase().replace("-", " "), "Pixel");
  assert.ok(token);
  assert.deepEqual(pairing.waiting().map(({ name }) => name), ["Pixel"]);
  assert.equal(pairing.isWaiting(token), true);
});

test("a code works once", () => {
  const pairing = new Pairing();
  const { code } = pairing.open();
  assert.ok(pairing.redeem(code, "Pixel"));
  assert.equal(pairing.redeem(code, "Other"), null);
  assert.equal(pairing.waiting().length, 1);
});

test("a code stops working after 2 minutes", () => {
  const now = clock();
  const pairing = new Pairing(now);
  const { code, expiresAt } = pairing.open();
  assert.equal(expiresAt, now.at + 2 * MINUTE);
  now.at += 2 * MINUTE;
  assert.equal(pairing.redeem(code, "Pixel"), null);
  assert.equal(pairing.codeExpiresAt(), null);
});

test("a code allows five attempts", () => {
  const pairing = new Pairing();
  const fifth = pairing.open().code;
  for (let attempt = 0; attempt < 4; attempt++) assert.equal(pairing.redeem(wrong(fifth), "Pixel"), null);
  assert.ok(pairing.redeem(fifth, "Pixel"), "the fifth attempt still counts");
  const sixth = pairing.open().code;
  for (let attempt = 0; attempt < 5; attempt++) assert.equal(pairing.redeem(wrong(sixth), "Pixel"), null);
  assert.equal(pairing.redeem(sixth, "Pixel"), null);
});

test("a new code replaces the previous one", () => {
  const pairing = new Pairing();
  const old = pairing.open().code;
  pairing.open();
  assert.equal(pairing.redeem(old, "Pixel"), null);
});

test("nothing works when no code was asked for", () => {
  assert.equal(new Pairing().redeem("", "Pixel"), null);
  assert.equal(new Pairing().redeem("2222-2222", "Pixel"), null);
});

test("a waiting phone is confirmed once, or refused, or forgotten after 5 minutes", () => {
  const now = clock();
  const pairing = new Pairing(now);
  const wait = (name: string) => pairing.redeem(pairing.open().code, name) as string;
  const first = wait("One");
  const { id } = pairing.waiting()[0]!;
  assert.deepEqual(pairing.take(id), { id, name: "One", tokenHash: hashToken(first), expiresAt: now.at + 5 * MINUTE });
  assert.equal(pairing.take(id), null);
  const second = wait("Two");
  now.at += 5 * MINUTE;
  assert.equal(pairing.isWaiting(second), false);
  assert.deepEqual(pairing.waiting(), []);
});

test("a name is one short readable line", () => {
  assert.equal(cleanName("  Kevin's \n\u202e iPhone "), "Kevin's iPhone");
  assert.equal(cleanName("x".repeat(60))?.length, 40);
  for (const value of ["", "  ", "\u200b", 5, null, undefined, {}]) assert.equal(cleanName(value), null);
});

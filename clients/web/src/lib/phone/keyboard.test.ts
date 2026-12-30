import assert from "node:assert/strict";
import { test } from "node:test";
import { aboveKeyboard } from "./keyboard";

/** An iPhone 16 with the app on its home screen: 852 high, of which it first reports 793. */
const phone = { height: 793, top: 0, tallest: 793, typing: false };

test("without a keyboard the page keeps the size of the screen, whatever the phone reports", () => {
  assert.equal(aboveKeyboard(phone), null, "one status bar short at launch");
  assert.equal(aboveKeyboard({ ...phone, top: -40 }), null, "pulled along by a finger");
  assert.equal(aboveKeyboard({ ...phone, top: 24 }), null, "left behind by a keyboard that closed");
});

test("the page fits above an open keyboard and stays in view", () => {
  assert.deepEqual(aboveKeyboard({ height: 457, top: 120, tallest: 852, typing: true }), { height: 457, top: 120 });
  assert.deepEqual(aboveKeyboard({ height: 457, top: -12, tallest: 852, typing: true }), { height: 457, top: 0 });
});

test("a text field without a keyboard on the screen changes nothing", () => {
  assert.equal(aboveKeyboard({ ...phone, height: 740, typing: true }), null, "only the bar of a real keyboard");
  assert.equal(aboveKeyboard({ ...phone, height: 457 }), null, "the field was left, the keyboard is still on its way out");
});

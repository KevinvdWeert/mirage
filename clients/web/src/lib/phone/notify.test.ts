import assert from "node:assert/strict";
import { test } from "node:test";
import { Notify, type Browser, type Server } from "./notify";

const KEY = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";
const KEYS = { p256dh: "point", auth: "secret" };

/** A browser with a push service, and a gateway that remembers one address. */
function phone({ permission = "default" as NotificationPermission, answer = "granted" as NotificationPermission } = {}) {
  const order: string[] = [];
  const state = { permission, server: { key: KEY, endpoint: null } as Server, current: null as PushSubscription | null, fails: false };
  let made = 0;
  const subscribe = () => {
    const endpoint = `https://push.test/${++made}`;
    const subscription = { endpoint, toJSON: () => ({ endpoint, expirationTime: null, keys: KEYS }), unsubscribe: async () => { order.push("unsubscribe"); state.current = null; return true; } };
    return state.current = subscription as unknown as PushSubscription;
  };
  const browser: Browser = {
    permission: () => state.permission,
    ask: async () => { order.push("ask"); return state.permission = answer; },
    pushManager: async () => ({
      getSubscription: async () => state.current,
      subscribe: async (options: PushSubscriptionOptionsInit) => {
        order.push("subscribe");
        assert.equal(options.userVisibleOnly, true);
        assert.equal(Buffer.from(options.applicationServerKey as Uint8Array).toString("base64url"), KEY);
        return subscribe();
      },
    }) as unknown as PushManager,
  };
  const sent: Array<[string, unknown]> = [];
  const sender = { send: async (path: string, body: Record<string, unknown>) => {
    if (state.fails) throw new Error("No connection to the computer.");
    sent.push([path, body]);
    state.server.endpoint = path.endsWith("/off") ? null : String(body.endpoint);
    return { ok: true };
  } };
  return { state, order, sent, subscribe, notify: new Notify({ browser, read: async () => ({ ...state.server }), sender }) };
}

test("the phone is asked for permission only after a tap", async () => {
  const { notify, order, sent } = phone();
  assert.equal(await notify.check(), "off");
  assert.deepEqual(order, []);
  assert.equal(await notify.turnOn(), "on");
  assert.deepEqual(order, ["ask", "subscribe"]);
  assert.deepEqual(sent, [["/m/api/notifications", { endpoint: "https://push.test/1", ...KEYS }]]);
  assert.equal(await notify.check(), "on");
});

test("asking is the first thing after the tap, or an iPhone refuses it", async () => {
  const { notify, order } = phone();
  const turning = notify.turnOn();
  assert.deepEqual(order, ["ask"], "before anything else was waited for");
  await turning;
});

test("a no to the phone's own question is respected", async () => {
  const { notify, sent, order } = phone({ answer: "denied" });
  assert.equal(await notify.turnOn(), "blocked");
  assert.equal(await notify.check(), "blocked");
  assert.deepEqual([sent, order], [[], ["ask"]]);
});

test("turning off ends it on both sides", async () => {
  const { notify, sent, state } = phone();
  await notify.turnOn();
  assert.equal(await notify.turnOff(), "off");
  assert.equal(sent.at(-1)![0], "/m/api/notifications/off");
  assert.equal(state.current, null);
  assert.equal(await notify.check(), "off");
});

test("a new address of the phone is passed on by itself", async () => {
  const { notify, state, subscribe, sent } = phone();
  await notify.turnOn();
  subscribe();
  assert.equal(await notify.check(), "on");
  assert.equal(state.server.endpoint, "https://push.test/2");
  assert.equal(sent.length, 2);
});

test("notifications that the computer forgot count as off, and can be turned on again", async () => {
  const { notify, state, order } = phone({ permission: "granted" });
  await notify.turnOn();
  state.server.endpoint = null;
  assert.equal(await notify.check(), "off");
  assert.equal(await notify.turnOn(), "on");
  assert.deepEqual(order.slice(-2), ["unsubscribe", "subscribe"], "the key may have changed");
});

test("without an answer from the computer they are not called on", async () => {
  const { notify, state } = phone();
  state.fails = true;
  await assert.rejects(notify.turnOn(), /No connection/);
  assert.equal(await notify.check(), "off");
});

test("a browser without notifications says so", async () => {
  const none = new Notify({ browser: null, read: async () => { throw new Error("not needed"); }, sender: { send: async () => ({}) } });
  assert.equal(await none.check(), "unsupported");
});

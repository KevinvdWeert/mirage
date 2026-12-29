import assert from "node:assert/strict";
import { test } from "node:test";
import { Passkey, type Device } from "./passkey";
import { Refused } from "./send";

const buffer = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
const encoded = (text: string) => Buffer.from(text).toString("base64url");

/** A phone that can sign, and a gateway that gives a new challenge each time. */
function phone({ credential = null as string | null, available = true } = {}) {
  const server = { credential, reads: 0, refuse: null as Error | null };
  const asked: Array<[string, Record<string, unknown>]> = [];
  const state = { cancel: false };
  const make = async (kind: string, options: unknown, response: Record<string, unknown>) => {
    asked.push([kind, options as Record<string, unknown>]);
    if (state.cancel) throw new DOMException("no", "NotAllowedError");
    return { id: encoded("key"), rawId: buffer("key"), response };
  };
  const device: Device = {
    available: async () => available,
    create: async (options) => make("create", options, { clientDataJSON: buffer("client"), getAuthenticatorData: () => buffer("data"), getPublicKey: () => buffer("public") }) as never,
    get: async (options) => make("get", options, { clientDataJSON: buffer("client"), authenticatorData: buffer("data"), signature: buffer("signed") }) as never,
  };
  const sent: Array<[string, unknown]> = [];
  const passkey = new Passkey({
    device,
    read: async () => ({ credential: server.credential, challenge: encoded(`challenge ${++server.reads}`), phone: "p1", name: "Pixel" }),
    sender: { send: async (path, body) => { sent.push([path, body]); if (server.refuse) throw server.refuse; return { ok: true }; } },
  });
  return { passkey, server, asked, sent, state };
}
const text = (value: unknown) => Buffer.from(value as Uint8Array).toString();

test("a phone without a face or finger reader cannot add one", async () => {
  assert.equal(await phone({ available: false }).passkey.check(), "unsupported");
  assert.equal(await phone().passkey.check(), "off");
  assert.equal(await phone({ credential: encoded("key") }).passkey.check(), "on");
});

test("adding asks the phone at once after the tap, and sends no private part", async () => {
  const { passkey, asked, sent } = phone();
  await passkey.check();
  const adding = passkey.add();
  assert.equal(asked.length, 1, "before anything else was waited for");
  assert.equal(await adding, "on");
  const [, options] = asked[0]! as unknown as [string, PublicKeyCredentialCreationOptions];
  assert.equal(text(options.challenge), "challenge 1");
  assert.equal(options.authenticatorSelection?.userVerification, "required");
  assert.deepEqual(options.pubKeyCredParams.map(({ alg }) => alg), [-7, -257]);
  assert.deepEqual(sent, [["/m/api/passkey", { credential: encoded("key"), clientData: encoded("client"), authenticatorData: encoded("data"), publicKey: encoded("public") }]]);
});

test("a check signs for the key that the computer knows", async () => {
  const { passkey, asked, sent } = phone({ credential: encoded("key") });
  await passkey.check();
  await passkey.confirm();
  const [kind, options] = asked[0]! as unknown as [string, PublicKeyCredentialRequestOptions];
  assert.deepEqual([kind, text(options.challenge), text(options.allowCredentials![0]!.id), options.userVerification], ["get", "challenge 1", "key", "required"]);
  assert.deepEqual(sent, [["/m/api/passkey/check", { credential: encoded("key"), clientData: encoded("client"), authenticatorData: encoded("data"), signature: encoded("signed") }]]);
});

test("after a cancelled or refused check the next one gets a new challenge", async () => {
  const { passkey, asked, state, server } = phone({ credential: encoded("key") });
  await passkey.check();
  state.cancel = true;
  await assert.rejects(passkey.confirm(), /not confirmed/);
  state.cancel = false;
  server.refuse = new Refused("The check did not work. Try again.", 403);
  await assert.rejects(passkey.confirm(), /did not work/);
  server.refuse = null;
  await passkey.confirm();
  assert.deepEqual(asked.map(([, { challenge }]) => text(challenge)), ["challenge 1", "challenge 2", "challenge 3"]);
});

import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { encrypt, parseSubscription, Push } from "../src/push.ts";
import { clock, folder, MINUTE } from "./helpers.ts";
import { subscription } from "./phone-keys.ts";

test("a message is encrypted as in the example of the standard", () => {
  // RFC 8291, section 5.
  const body = encrypt("When I grow up, I want to be a watermelon", {
    endpoint: "https://fcm.googleapis.com/x", auth: "BTBZMqHH6r4Tts7J_aSIgg",
    p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  }, { privateKey: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", salt: "DGv6ra1nlYgDCS1FRnbzlw" });
  assert.equal(body.toString("base64url"), "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
});

test("only the push services of phones are accepted as an address", () => {
  const { endpoint: _, ...keys } = subscription().subscription;
  for (const endpoint of ["https://fcm.googleapis.com/fcm/send/a:b", "https://web.push.apple.com/QGx", "https://updates.push.services.mozilla.com/wpush/v2/g"]) {
    assert.equal(parseSubscription({ endpoint, ...keys })?.endpoint, endpoint);
  }
  for (const endpoint of [
    "http://fcm.googleapis.com/x", "https://127.0.0.1:3000/api/engagements", "https://localhost/x", "https://fcm.googleapis.com.evil.test/x", "https://evilpush.apple.com/x", "https://push.apple.com.evil.test/", "https://fcm.googleapis.com:8443/x",
    "https://user:pw@fcm.googleapis.com/x", "https://evil.test/fcm.googleapis.com", "file:///etc/passwd", "", `https://fcm.googleapis.com/${"x".repeat(3000)}`, 5, null,
  ]) assert.equal(parseSubscription({ endpoint, ...keys }), null, String(endpoint));
  const endpoint = "https://web.push.apple.com/x";
  for (const change of [{ p256dh: "abc" }, { p256dh: Buffer.alloc(65, 4).toString("base64url") }, { auth: "abc" }, { auth: 5 }, { p256dh: undefined }]) assert.equal(parseSubscription({ endpoint, ...keys, ...change }), null, JSON.stringify(change));
});

function pushTo(t: Parameters<typeof folder>[0], answer: () => Response | Promise<Response>) {
  const calls: Array<{ url: string; init: RequestInit & { headers: Record<string, string> } }> = [];
  const dir = folder(t);
  const now = clock();
  const make = () => new Push(dir, { now, fetch: async (url, init) => { calls.push({ url: String(url), init: init as never }); return answer(); } });
  return { calls, dir, now, make, push: make() };
}

test("the phone can read the message, and the push service can check who sent it", async (t) => {
  const { calls, push, now } = pushTo(t, () => new Response(null, { status: 201 }));
  const phone = subscription();
  assert.equal(await push.send(phone.subscription, { kind: "question" }, { ttl: 60, topic: "abc" }), "sent");
  const [{ url, init }] = calls as [typeof calls[0]];
  assert.equal(url, phone.subscription.endpoint);
  assert.equal(init.redirect, "error");
  assert.deepEqual([init.headers["content-encoding"], init.headers.ttl, init.headers.topic, init.headers.urgency], ["aes128gcm", "60", "abc", "high"]);
  assert.deepEqual(JSON.parse(phone.read(Buffer.from(init.body as Uint8Array))), { kind: "question" });

  const [, token, key] = /^vapid t=([\w.-]+), k=([\w-]+)$/.exec(init.headers.authorization!)!;
  assert.equal(key, push.publicKey);
  const [head, claims, signature] = token!.split(".") as [string, string, string];
  const point = Buffer.from(key!, "base64url");
  const publicKey = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") } });
  assert.ok(verify("sha256", Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")));
  const { aud, exp, sub } = JSON.parse(Buffer.from(claims, "base64url").toString()) as { aud: string; exp: number; sub: string };
  assert.equal(aud, "https://fcm.googleapis.com");
  assert.ok(exp * 1000 > now.at && exp * 1000 < now.at + 24 * 60 * MINUTE);
  assert.match(sub, /^mailto:[^@\s]+@example\.com$/, "says nothing about the operator");
});

test("the sender keeps its key after a restart, and its signature for an hour or more", async (t) => {
  const { calls, push, make, dir, now } = pushTo(t, () => new Response(null, { status: 201 }));
  assert.equal(make().publicKey, push.publicKey);
  assert.equal(statSync(path.join(dir, "push-key.json")).mode & 0o777, 0o600);
  const { subscription: to } = subscription();
  const sign = async () => { await push.send(to, {}, { ttl: 1, topic: "a" }); return calls.at(-1)!.init.headers.authorization; };
  const first = await sign();
  now.at += 61 * MINUTE;
  assert.equal(await sign(), first);
  now.at += 24 * 60 * MINUTE;
  assert.notEqual(await sign(), first);
});

test("an answer of the push service says what to do next", async (t) => {
  let answer: () => Response = () => new Response();
  const { push } = pushTo(t, () => answer());
  const send = () => push.send(subscription().subscription, {}, { ttl: 1, topic: "a" });
  for (const [status, result] of [[200, "sent"], [201, "sent"], [404, "gone"], [410, "gone"], [429, "later"], [500, "later"], [503, "later"], [400, "refused"], [403, "refused"], [413, "refused"]] as const) {
    answer = () => new Response(null, { status });
    assert.equal(await send(), result, String(status));
  }
  answer = () => { throw new TypeError("offline"); };
  assert.equal(await send(), "later");
});

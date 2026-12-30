import { createCipheriv, createECDH, createPrivateKey, type ECDH, hkdfSync, type KeyObject, randomBytes, sign } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/** Where one phone gets its notifications, and the keys that only that phone can read them with. */
export interface Subscription { endpoint: string; p256dh: string; auth: string }
/** `gone` means that the phone no longer listens, `later` that another attempt can help. */
export type Delivery = "sent" | "gone" | "later" | "refused";

/** The gateway calls the address that a phone gives it, so it must be a push service and never something in this network. */
const SERVICES = /^(?:fcm\.googleapis\.com|(?:[a-z0-9-]+\.)+push\.apple\.com|(?:[a-z0-9-]+\.)+push\.services\.mozilla\.com)$/;
const CURVE = "prime256v1";
const RECORD = 4096;
const SEND_MS = 15_000;
const HOUR = 60 * 60_000;
/** Apple refuses more than a day, and wants the same signature for at least an hour. */
const SIGNED_MS = 12 * HOUR;
/** Push services ask for a contact. This one is neutral: it must not tell them who runs this. */
const CONTACT = "mailto:mirage@example.com";

const bytes = (text: string) => Buffer.from(text, "base64url");
const derive = (secret: Buffer, salt: Buffer, info: Buffer | string, length: number) => Buffer.from(hkdfSync("sha256", secret, salt, info, length));

function sharedSecret(own: ECDH, point: Buffer): Buffer | null {
  try { return own.computeSecret(point); } catch { return null; }
}

export function parseSubscription({ endpoint, p256dh, auth }: Record<string, unknown>): Subscription | null {
  if (typeof endpoint !== "string" || endpoint.length > 2000 || typeof p256dh !== "string" || typeof auth !== "string") return null;
  let url: URL;
  try { url = new URL(endpoint); } catch { return null; }
  if (url.protocol !== "https:" || url.port || url.username || url.password || !SERVICES.test(url.hostname)) return null;
  const probe = createECDH(CURVE);
  probe.generateKeys();
  if (bytes(auth).length !== 16 || bytes(p256dh).length !== 65 || !sharedSecret(probe, bytes(p256dh))) return null;
  return { endpoint: url.href, p256dh, auth };
}

/** Message encryption for web push, RFC 8291. `fixed` replaces what is random, to compare with its example. */
export function encrypt(text: string, to: Subscription, fixed?: { privateKey: string; salt: string }): Buffer {
  const own = createECDH(CURVE);
  if (fixed) own.setPrivateKey(bytes(fixed.privateKey));
  else own.generateKeys();
  const salt = fixed ? bytes(fixed.salt) : randomBytes(16);
  const point = own.getPublicKey();
  const secret = derive(own.computeSecret(bytes(to.p256dh)), bytes(to.auth), Buffer.concat([Buffer.from("WebPush: info\0"), bytes(to.p256dh), point]), 32);
  const cipher = createCipheriv("aes-128-gcm", derive(secret, salt, "Content-Encoding: aes128gcm\0", 16), derive(secret, salt, "Content-Encoding: nonce\0", 12));
  const size = Buffer.alloc(5);
  size.writeUInt32BE(RECORD);
  size[4] = point.length;
  // The 2 marks the end of the last record.
  return Buffer.concat([salt, size, point, cipher.update(text), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]);
}

/** Sends encrypted notifications through the push service of the phone. */
export class Push {
  readonly publicKey: string;
  readonly #key: KeyObject;
  readonly #now: () => number;
  readonly #fetch: typeof fetch;
  readonly #signed = new Map<string, { token: string; until: number }>();

  constructor(dir: string, { now = Date.now, fetch: call = fetch }: { now?: () => number; fetch?: typeof fetch } = {}) {
    const file = path.join(dir, "push-key.json");
    const own = createECDH(CURVE);
    if (existsSync(file)) {
      own.setPrivateKey(bytes((JSON.parse(readFileSync(file, "utf8")) as { privateKey: string }).privateKey));
    } else {
      own.generateKeys();
      writeFileSync(file, `${JSON.stringify({ privateKey: own.getPrivateKey("base64url") })}\n`, { mode: 0o600 });
    }
    const point = own.getPublicKey();
    this.publicKey = point.toString("base64url");
    // Leading zeros are left out of the key, but a JWK needs its full length.
    const d = Buffer.concat([Buffer.alloc(32), own.getPrivateKey()]).subarray(-32);
    this.#key = createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", d: d.toString("base64url"), x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") } });
    this.#now = now;
    this.#fetch = call;
  }

  /** `topic` replaces an earlier message about the same thing that the phone did not get yet. */
  async send(to: Subscription, message: object, { ttl, topic }: { ttl: number; topic: string }): Promise<Delivery> {
    let status: number;
    try {
      const response = await this.#fetch(to.endpoint, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(SEND_MS), body: new Uint8Array(encrypt(JSON.stringify(message), to)),
        headers: {
          authorization: `vapid t=${this.#token(new URL(to.endpoint).origin)}, k=${this.publicKey}`,
          "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: String(ttl), topic, urgency: "high",
        },
      });
      await response.body?.cancel();
      status = response.status;
    } catch {
      return "later";
    }
    if (status >= 200 && status < 300) return "sent";
    if (status === 404 || status === 410) return "gone";
    if (status === 429 || status >= 500) return "later";
    console.error(`a push service refused a notification: HTTP ${status}`);
    return "refused";
  }

  #token(audience: string): string {
    const known = this.#signed.get(audience);
    if (known && this.#now() < known.until) return known.token;
    const until = this.#now() + SIGNED_MS;
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    // Still valid for an hour when it is used for the last time.
    const content = `${encode({ typ: "JWT", alg: "ES256" })}.${encode({ aud: audience, exp: Math.floor((until + HOUR) / 1000), sub: CONTACT })}`;
    const token = `${content}.${sign("sha256", Buffer.from(content), { key: this.#key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
    this.#signed.set(audience, { token, until });
    return token;
  }
}

import { createHash, createPublicKey, type KeyObject, randomBytes, verify } from "node:crypto";

/**
 * A look at a face or finger on the phone, as a signature (Web Authentication).
 * The phone keeps the private key and signs only after that look.
 */

/** `key` is the public key, so it is no secret. */
export interface Passkey { id: string; key: string }

const CHALLENGE_MS = 5 * 60_000;
const FRESH_MS = 15 * 60_000;
/** Somebody was there, and the phone knew them. */
const PRESENT_AND_VERIFIED = 0x05;
const HAS_CREDENTIAL = 0x40;
const CREDENTIAL_AT = 55;

type Body = Record<string, unknown>;

function bytes(value: unknown): Buffer | null {
  return typeof value === "string" && value.length <= 8192 && /^[\w-]+$/.test(value) ? Buffer.from(value, "base64url") : null;
}

/** The kinds that phones make: a P-256 key or an RSA key. Both are used with SHA-256. */
function parseKey(spki: unknown): KeyObject | null {
  const der = bytes(spki);
  try {
    const key = der && createPublicKey({ key: der, format: "der", type: "spki" });
    const { namedCurve, modulusLength = 0 } = key?.asymmetricKeyDetails ?? {};
    return key && ((key.asymmetricKeyType === "ec" && namedCurve === "prime256v1") || (key.asymmetricKeyType === "rsa" && modulusLength >= 2048)) ? key : null;
  } catch {
    return null;
  }
}

/** Whether the phone made this now, for this address, after it knew who held it. */
function parseAnswer(body: Body, type: string, challenge: string, address: string): { client: Buffer; data: Buffer } | null {
  const client = bytes(body.clientData);
  const data = bytes(body.authenticatorData);
  if (!client || !data || data.length < 37) return null;
  let said: Body;
  try { said = JSON.parse(client.toString("utf8")) as Body; } catch { return null; }
  if (said?.type !== type || said.challenge !== challenge || said.origin !== address || said.crossOrigin === true) return null;
  if (!data.subarray(0, 32).equals(createHash("sha256").update(new URL(address).hostname).digest())) return null;
  return (data[32]! & PRESENT_AND_VERIFIED) === PRESENT_AND_VERIFIED ? { client, data } : null;
}

/** Remembers per phone what it must sign, and when it last did. Gone after a restart, so then it asks again. */
export class Checks {
  readonly #now: () => number;
  readonly #challenges = new Map<string, { value: string; until: number }>();
  readonly #last = new Map<string, number>();

  constructor(now: () => number) { this.#now = now; }

  challenge(phone: string): string {
    const value = randomBytes(32).toString("base64url");
    this.#challenges.set(phone, { value, until: this.#now() + CHALLENGE_MS });
    return value;
  }

  isFresh(phone: string): boolean {
    return this.#now() - (this.#last.get(phone) ?? -Infinity) <= FRESH_MS;
  }

  /** The new passkey, or null when it could not be checked later. Adding it counts as a check. */
  add(phone: string, body: Body, address: string): Passkey | null {
    const answer = parseAnswer(body, "webauthn.create", this.#take(phone), address);
    const id = bytes(body.credential);
    if (!answer || !id || !parseKey(body.publicKey)) return null;
    const { data } = answer;
    const named = (data[32]! & HAS_CREDENTIAL) !== 0 && data.length > CREDENTIAL_AT && data.readUInt16BE(CREDENTIAL_AT - 2) === id.length && data.subarray(CREDENTIAL_AT, CREDENTIAL_AT + id.length).equals(id);
    if (!named) return null;
    this.#last.set(phone, this.#now());
    return { id: body.credential as string, key: body.publicKey as string };
  }

  check(phone: string, passkey: Passkey, body: Body, address: string): boolean {
    const answer = parseAnswer(body, "webauthn.get", this.#take(phone), address);
    const signature = bytes(body.signature);
    const key = parseKey(passkey.key);
    if (!answer || !signature || !key || body.credential !== passkey.id) return false;
    const signed = Buffer.concat([answer.data, createHash("sha256").update(answer.client).digest()]);
    if (!verify("sha256", signed, key, signature)) return false;
    this.#last.set(phone, this.#now());
    return true;
  }

  /** A challenge works once, also when the answer is wrong. */
  #take(phone: string): string {
    const open = this.#challenges.get(phone);
    this.#challenges.delete(phone);
    return open && this.#now() < open.until ? open.value : randomBytes(32).toString("base64url");
  }
}

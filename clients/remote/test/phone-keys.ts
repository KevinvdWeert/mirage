import { createDecipheriv, createECDH, createHash, generateKeyPairSync, hkdfSync, randomBytes, sign } from "node:crypto";

/** A phone with its own keys: what it gives to the gateway, and how it reads a message. */
export function subscription(endpoint = "https://fcm.googleapis.com/fcm/send/abc") {
  const keys = createECDH("prime256v1");
  const point = keys.generateKeys();
  const auth = randomBytes(16);
  const read = (body: Buffer): string => {
    const salt = body.subarray(0, 16);
    const sender = body.subarray(21, 21 + body[20]!);
    const secret = Buffer.from(hkdfSync("sha256", keys.computeSecret(sender), auth, Buffer.concat([Buffer.from("WebPush: info\0"), point, sender]), 32));
    const key = Buffer.from(hkdfSync("sha256", secret, salt, "Content-Encoding: aes128gcm\0", 16));
    const nonce = Buffer.from(hkdfSync("sha256", secret, salt, "Content-Encoding: nonce\0", 12));
    const data = body.subarray(21 + body[20]!);
    const cipher = createDecipheriv("aes-128-gcm", key, nonce);
    cipher.setAuthTag(data.subarray(-16));
    const text = Buffer.concat([cipher.update(data.subarray(0, -16)), cipher.final()]);
    return text.subarray(0, text.lastIndexOf(2)).toString();
  };
  return { subscription: { endpoint, p256dh: point.toString("base64url"), auth: auth.toString("base64url") }, read };
}

type Change = { flags?: number; origin?: string; host?: string; type?: string; crossOrigin?: boolean };

/** Does what the phone does with a passkey, after a look at a face or finger. */
export function authenticator(host: string, origin: string, kind: "prime256v1" | "secp384r1" | "rsa" = "prime256v1") {
  const { privateKey, publicKey } = kind === "rsa" ? generateKeyPairSync("rsa", { modulusLength: 2048 }) : generateKeyPairSync("ec", { namedCurve: kind });
  const credential = randomBytes(20);
  const id = credential.toString("base64url");
  const spki = publicKey.export({ format: "der", type: "spki" }).toString("base64url");
  const clientData = (type: string, challenge: string, change: Change) => Buffer.from(JSON.stringify({ type: change.type ?? type, challenge, origin: change.origin ?? origin, crossOrigin: change.crossOrigin ?? false }));
  const data = (flags: number, change: Change, more = Buffer.alloc(0)) => Buffer.concat([createHash("sha256").update(change.host ?? host).digest(), Buffer.from([change.flags ?? flags, 0, 0, 0, 0]), more]);
  return {
    id, publicKey: spki,
    create(challenge: string, change: Change = {}) {
      const attested = Buffer.concat([Buffer.alloc(16), Buffer.from([0, credential.length]), credential, Buffer.from("cose key")]);
      return { credential: id, publicKey: spki, clientData: clientData("webauthn.create", challenge, change).toString("base64url"), authenticatorData: data(0x45, change, attested).toString("base64url") };
    },
    sign(challenge: string, change: Change = {}) {
      const client = clientData("webauthn.get", challenge, change);
      const authenticatorData = data(0x05, change);
      const signature = sign("sha256", Buffer.concat([authenticatorData, createHash("sha256").update(client).digest()]), privateKey);
      return { credential: id, clientData: client.toString("base64url"), authenticatorData: authenticatorData.toString("base64url"), signature: signature.toString("base64url") };
    },
  };
}

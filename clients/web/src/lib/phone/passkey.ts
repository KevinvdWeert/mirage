import { decode, encode } from "./base64url";
import type { Sender } from "./send";

export type PasskeyState = "unsupported" | "off" | "on";
/** What the browser offers, apart from the page so it can be tested. */
export interface Device {
  available: () => Promise<boolean>;
  create: (options: PublicKeyCredentialCreationOptions) => Promise<PublicKeyCredential>;
  get: (options: PublicKeyCredentialRequestOptions) => Promise<PublicKeyCredential>;
}
/** What the gateway knows, with something new to sign. */
export interface PasskeyInfo { credential: string | null; challenge: string; phone: string; name: string }

const PATH = "/m/api/passkey";
const ES256 = -7;
const RS256 = -257;

/** The face or finger check of this phone. */
export class Passkey {
  readonly #device: Device | null;
  readonly #read: () => Promise<PasskeyInfo>;
  readonly #sender: Pick<Sender, "send">;
  #info: PasskeyInfo | null = null;

  constructor({ device, read, sender }: { device: Device | null; read: () => Promise<PasskeyInfo>; sender: Pick<Sender, "send"> }) {
    this.#device = device;
    this.#read = read;
    this.#sender = sender;
  }

  /** Do this shortly before a tap, because `add` and `confirm` must ask the phone at once. */
  async check(): Promise<PasskeyState> {
    const available = this.#device !== null && await this.#device.available();
    this.#info = await this.#read();
    return this.#info.credential ? "on" : available ? "off" : "unsupported";
  }

  /** Call this from a tap: an iPhone shows its question only then. */
  async add(): Promise<PasskeyState> {
    await this.#sign(PATH, async (device, { challenge, phone, name }) => {
      const { rawId, response } = await device.create({
        challenge: decode(challenge), rp: { name: "Mirage" }, user: { id: new TextEncoder().encode(phone), name, displayName: name },
        pubKeyCredParams: [ES256, RS256].map((alg) => ({ type: "public-key", alg })), attestation: "none",
        authenticatorSelection: { authenticatorAttachment: "platform", residentKey: "discouraged", userVerification: "required" },
      });
      const made = response as AuthenticatorAttestationResponse;
      const publicKey = made.getPublicKey();
      if (!publicKey) throw new Error("This phone makes a kind of passkey that Mirage cannot use.");
      return { credential: encode(rawId), clientData: encode(made.clientDataJSON), authenticatorData: encode(made.getAuthenticatorData()), publicKey: encode(publicKey) };
    });
    return "on";
  }

  /** Call this from a tap too. */
  confirm(): Promise<void> {
    return this.#sign(`${PATH}/check`, async (device, { challenge, credential }) => {
      if (!credential) throw new Error("This phone has no passkey.");
      const { rawId, response } = await device.get({ challenge: decode(challenge), allowCredentials: [{ type: "public-key", id: decode(credential) }], userVerification: "required" });
      const signed = response as AuthenticatorAssertionResponse;
      return { credential: encode(rawId), clientData: encode(signed.clientDataJSON), authenticatorData: encode(signed.authenticatorData), signature: encode(signed.signature) };
    });
  }

  async #sign(path: string, make: (device: Device, info: PasskeyInfo) => Promise<Record<string, unknown>>): Promise<void> {
    if (!this.#device) throw new Error("This browser cannot use a passkey.");
    if (!this.#info) throw new Error("Not ready yet. Try again.");
    try {
      const body = await make(this.#device, this.#info).catch((error: unknown) => {
        // The browser says the same for "cancelled", "too late" and "no such passkey".
        throw error instanceof DOMException ? new Error("It was not confirmed. Try again.") : error;
      });
      await this.#sender.send(path, body);
    } catch (error) {
      // A challenge works once.
      this.#info = await this.#read().catch(() => null);
      throw error;
    }
  }
}

export function thisDevice(): Device | null {
  if (typeof window === "undefined" || !("PublicKeyCredential" in window) || !("getPublicKey" in AuthenticatorAttestationResponse.prototype)) return null;
  return {
    available: () => PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(),
    create: async (publicKey) => await navigator.credentials.create({ publicKey }) as PublicKeyCredential,
    get: async (publicKey) => await navigator.credentials.get({ publicKey }) as PublicKeyCredential,
  };
}

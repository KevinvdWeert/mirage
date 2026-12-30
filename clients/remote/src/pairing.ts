import { createHash, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { hashToken, newToken } from "./store.ts";

/** Without 0, 1, I and O, which are easy to confuse on a phone. */
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const CODE_MS = 2 * 60_000;
const ATTEMPTS = 5;
const WAIT_MS = 5 * 60_000;
const NAME_LENGTH = 40;

export interface Waiting { id: string; name: string; tokenHash: string; expiresAt: number }

const digest = (value: string) => createHash("sha256").update(value).digest();
const normalize = (code: string) => code.toUpperCase().replace(/[\s-]/g, "");

/** A name on one line, without characters that hide or reorder text. */
export function cleanName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const line = value.replace(/[\p{Cf}\p{Co}\p{Cs}\p{Cn}]/gu, "").replace(/[\p{Cc}\s]+/gu, " ").trim();
  return [...line].slice(0, NAME_LENGTH).join("").trim() || null;
}

/** The code on the desktop, and phones that wait for a yes there. Kept in memory only. */
export class Pairing {
  readonly #now: () => number;
  #code: { digest: Buffer; expiresAt: number; attempts: number } | null = null;
  #waiting: Waiting[] = [];

  constructor(now: () => number = Date.now) { this.#now = now; }

  open(): { code: string; expiresAt: number } {
    const characters = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
    const expiresAt = this.#now() + CODE_MS;
    this.#code = { digest: digest(characters), expiresAt, attempts: 0 };
    return { code: `${characters.slice(0, 4)}-${characters.slice(4)}`, expiresAt };
  }

  codeExpiresAt(): number | null {
    if (this.#code && this.#now() >= this.#code.expiresAt) this.#code = null;
    return this.#code?.expiresAt ?? null;
  }

  /** The session token for a phone with the right code; it still has to be confirmed. */
  redeem(code: string, name: string): string | null {
    if (this.codeExpiresAt() === null || !this.#code) return null;
    this.#code.attempts += 1;
    const right = timingSafeEqual(digest(normalize(code)), this.#code.digest);
    if (right || this.#code.attempts >= ATTEMPTS) this.#code = null;
    if (!right) return null;
    const token = newToken();
    this.#waiting.push({ id: randomUUID(), name, tokenHash: token.hash, expiresAt: this.#now() + WAIT_MS });
    return token.value;
  }

  waiting(): Waiting[] {
    this.#waiting = this.#waiting.filter((entry) => this.#now() < entry.expiresAt);
    return [...this.#waiting];
  }

  isWaiting(token: string): boolean {
    const hash = hashToken(token);
    return this.waiting().some((entry) => entry.tokenHash === hash);
  }

  /** End the wait of a phone, to confirm or to refuse it. */
  take(id: string): Waiting | null {
    const entry = this.waiting().find((waiting) => waiting.id === id);
    if (!entry) return null;
    this.#waiting = this.#waiting.filter((waiting) => waiting !== entry);
    return entry;
  }
}

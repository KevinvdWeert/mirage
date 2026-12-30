import { createHash, randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Passkey } from "./passkey.ts";
import type { Subscription } from "./push.ts";

/** A paired phone. Only a hash of its session token is kept. */
export interface Device {
  id: string;
  name: string;
  tokenHash: string;
  pairedAt: number;
  lastUsed: number;
  /** Where its notifications go, while they are on. */
  push?: Subscription;
  /** Once added it stays until the phone is removed, so a thief cannot replace it. */
  passkey?: Passkey;
}

interface State {
  address: string | null;
  devices: Device[];
}

export interface LogEntry { time: string; phone: string; action: string }

export const SESSION_MS = 30 * 24 * 60 * 60_000;
/** Saving every request would only wear the disk. */
const SAVE_USE_MS = 60_000;
const LOG_BYTES = 1_000_000;

export const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

export function newToken(): { value: string; hash: string } {
  const value = randomBytes(32).toString("base64url");
  return { value, hash: hashToken(value) };
}

/** The site that phones open. A cookie needs https, except on this computer itself. */
export function parseAddress(value: string): string {
  let url: URL | null = null;
  try { url = new URL(value); } catch { /* Reported below. */ }
  const local = url?.protocol === "http:" && url.hostname === "127.0.0.1";
  const bare = url !== null && url.pathname === "/" && !url.search && !url.hash && !url.username && !url.password;
  if (!url || !bare || (url.protocol !== "https:" && !local)) throw new Error("The address must look like https://name.tailnet.ts.net");
  return url.origin;
}

function readState(file: string): State {
  if (!existsSync(file)) return { address: null, devices: [] };
  try {
    const saved = JSON.parse(readFileSync(file, "utf8")) as State;
    if (!Array.isArray(saved.devices)) throw new Error("no devices");
    return { address: saved.address ?? null, devices: saved.devices };
  } catch {
    // Starting empty would silently forget which phones are paired.
    throw new Error(`${file} cannot be read. Repair it, or delete it and pair your phones again.`);
  }
}

/** What survives a restart: the address, the paired phones and the action log. */
export class Store {
  readonly dir: string;
  readonly #file: string;
  readonly #log: string;
  readonly #now: () => number;
  readonly #state: State;
  readonly #savedUse = new Map<string, number>();

  constructor(dir: string, now: () => number = Date.now) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    this.dir = dir;
    this.#file = path.join(dir, "state.json");
    this.#log = path.join(dir, "actions.jsonl");
    this.#now = now;
    this.#state = readState(this.#file);
    for (const device of this.#state.devices) this.#savedUse.set(device.id, device.lastUsed);
  }

  get address(): string | null { return this.#state.address; }

  setAddress(value: string): void {
    this.#state.address = parseAddress(value);
    this.#save();
  }

  devices(): Device[] {
    return this.#state.devices.filter((device) => this.#now() - device.lastUsed <= SESSION_MS);
  }

  add(name: string, tokenHash: string): Device {
    const now = this.#now();
    const device: Device = { id: randomUUID(), name, tokenHash, pairedAt: now, lastUsed: now };
    this.#state.devices = [...this.devices(), device];
    this.#save();
    return device;
  }

  /** The phone with this token, if it is paired; counts as use. */
  find(token: string): Device | null {
    const hash = hashToken(token);
    const device = this.devices().find((entry) => entry.tokenHash === hash);
    if (!device) return null;
    device.lastUsed = this.#now();
    if (device.lastUsed - (this.#savedUse.get(device.id) ?? 0) >= SAVE_USE_MS) this.#save();
    return device;
  }

  remove(id: string): boolean {
    const left = this.#state.devices.filter((device) => device.id !== id);
    if (left.length === this.#state.devices.length) return false;
    this.#state.devices = left;
    this.#save();
    return true;
  }

  /** With `endpoint` only when that is still the address, because the phone may have a new one by now. */
  setPush(id: string, push: Subscription | null, endpoint?: string): void {
    const device = this.#state.devices.find((entry) => entry.id === id);
    if (!device || (endpoint !== undefined && device.push?.endpoint !== endpoint)) return;
    // A phone that was paired before under another name would be told twice.
    for (const entry of this.#state.devices) if (entry === device || (push && entry.push?.endpoint === push.endpoint)) delete entry.push;
    if (push) device.push = push;
    this.#save();
  }

  setPasskey(id: string, passkey: Passkey): void {
    const device = this.#state.devices.find((entry) => entry.id === id);
    if (!device) return;
    device.passkey = passkey;
    this.#save();
  }

  /** Never the content of a message, only what was done. */
  log(phone: string, action: string): void {
    const entry: LogEntry = { time: new Date(this.#now()).toISOString(), phone, action };
    if (existsSync(this.#log) && statSync(this.#log).size > LOG_BYTES) renameSync(this.#log, `${this.#log}.1`);
    appendFileSync(this.#log, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  }

  readLog(): LogEntry[] {
    if (!existsSync(this.#log)) return [];
    return readFileSync(this.#log, "utf8").split("\n").filter(Boolean).flatMap((line) => {
      try { return [JSON.parse(line) as LogEntry]; } catch { return []; }
    });
  }

  #save(): void {
    const next = `${this.#file}.new`;
    writeFileSync(next, `${JSON.stringify(this.#state, null, 2)}\n`, { mode: 0o600 });
    renameSync(next, this.#file);
    for (const device of this.#state.devices) this.#savedUse.set(device.id, device.lastUsed);
  }
}

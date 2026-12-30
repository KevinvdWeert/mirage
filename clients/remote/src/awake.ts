import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const RETRY_MS = 5 * 60_000;
const LOW_PERCENT = 10;

export interface Power { mains: boolean; low: boolean }

/** A computer without a battery of its own is always on mains power. */
export function readPower(dir = "/sys/class/power_supply"): Power {
  const read = (name: string, file: string) => { try { return readFileSync(path.join(dir, name, file), "utf8").trim(); } catch { return ""; } };
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { /* Not on every system. */ }
  // The battery of a mouse is listed too, with the scope of a device.
  const own = names.filter((name) => read(name, "scope") !== "Device");
  const batteries = own.filter((name) => read(name, "type") === "Battery").map((name) => Number(read(name, "capacity") || 100));
  const plugs = own.filter((name) => read(name, "type") !== "Battery" && read(name, "online") !== "");
  const mains = !batteries.length || !plugs.length || plugs.some((name) => read(name, "online") !== "0");
  return { mains, low: !mains && Math.max(...batteries) < LOW_PERCENT };
}

/** Held until `release`. Emits `end` when the system does not allow it, or stops allowing it. */
interface Lock extends EventEmitter { release(): void }

/** systemd holds the lock as long as `cat` runs, and `cat` ends together with this process. */
function inhibit(what: string): Lock {
  const child = spawn("systemd-inhibit", [`--what=${what}`, "--mode=block", "--who=Mirage", "--why=An agent is working, followed from a phone", "cat"], { stdio: ["pipe", "ignore", "ignore"] });
  const lock = Object.assign(new EventEmitter(), { release: () => { child.stdin.end(); } });
  child.stdin.on("error", () => { /* It ended before. */ });
  child.on("error", () => lock.emit("end"));
  child.on("exit", () => lock.emit("end"));
  return lock;
}

interface Options { now?: () => number; power?: () => Power; inhibit?: (what: string) => Lock }

/** Keeps the computer from going to sleep, where the system has a way to ask for that. */
export class Awake {
  readonly #now: () => number;
  readonly #power: () => Power;
  readonly #inhibit: (what: string) => Lock;
  #held: { what: string; lock: Lock } | null = null;
  #retryAt = 0;
  #said = false;

  constructor({ now = Date.now, power = readPower, inhibit: ask = inhibit }: Options = {}) {
    this.#now = now;
    this.#power = power;
    this.#inhibit = ask;
  }

  set(active: boolean): void {
    const { mains, low } = this.#power();
    // Closed in a bag, a laptop on its battery gets hot and empty.
    const what = !active || low ? null : mains ? "sleep:handle-lid-switch" : "sleep";
    if (what === (this.#held?.what ?? null)) return;
    const last = this.#held;
    this.#held = null;
    if (what && this.#now() >= this.#retryAt) this.#hold(what);
    last?.lock.release();
  }

  close(): void {
    this.#held?.lock.release();
    this.#held = null;
  }

  #hold(what: string): void {
    const lock = this.#inhibit(what);
    this.#held = { what, lock };
    lock.once("end", () => {
      if (this.#held?.lock !== lock) return;
      this.#held = null;
      this.#retryAt = this.#now() + RETRY_MS;
      if (!this.#said) console.error("This system does not let Mirage keep the computer awake.");
      this.#said = true;
    });
  }
}

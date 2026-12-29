const WAIT_MS = [30_000, 60_000, 2 * 60_000, 5 * 60_000];

/**
 * Keeps the workspace running while remote control is on: starts it with the
 * gateway and after a crash. One that somebody stopped stays off.
 */
export class Keeper {
  /** Runs `mirage` with these arguments and says whether that worked. */
  readonly #mirage: (args: string[]) => Promise<boolean>;
  readonly #now: () => number;
  #wanted = true;
  #wasOn = false;
  #busy = false;
  #attempts = 0;
  #nextAt = 0;

  constructor(mirage: (args: string[]) => Promise<boolean>, now: () => number = Date.now) {
    this.#mirage = mirage;
    this.#now = now;
  }

  async check(on: boolean): Promise<void> {
    if (on) {
      this.#wanted = this.#wasOn = true;
      this.#attempts = this.#nextAt = 0;
      return;
    }
    if (this.#busy) return;
    this.#busy = true;
    try {
      if (this.#wasOn) this.#wanted = await this.#mirage(["crashed"]);
      this.#wasOn = false;
      if (!this.#wanted || this.#now() < this.#nextAt) return;
      this.#nextAt = this.#now() + WAIT_MS[Math.min(this.#attempts, WAIT_MS.length - 1)]!;
      this.#attempts += 1;
      await this.#mirage(["--no-open"]);
    } finally {
      this.#busy = false;
    }
  }
}

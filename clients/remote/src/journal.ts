import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { Refusal } from "./refusal.ts";

type Result = Record<string, unknown>;
interface Entry { id: string; at: number; /** Missing while the result is unknown. */ result?: Result; dropped?: true }

const KEEP_MS = 7 * 24 * 60 * 60_000;

const uncertain = () => new Refusal(409, "It is not certain that this was sent. Check the conversation before you send it again.", { uncertain: true });

/**
 * Sends every write once. A phone on a mobile network repeats a request when it
 * misses the answer, so the id is saved before sending and the answer after it.
 */
export class Journal {
  readonly #file: string;
  readonly #now: () => number;
  readonly #entries = new Map<string, Entry>();
  readonly #busy = new Map<string, Promise<Result>>();

  constructor(file: string, now: () => number = Date.now) {
    this.#file = file;
    this.#now = now;
    if (!existsSync(file)) return;
    for (const line of readFileSync(file, "utf8").split("\n")) {
      let entry: Entry;
      try { entry = JSON.parse(line) as Entry; } catch { continue; } // A crash can cut off the last line.
      if (entry.dropped || now() - entry.at > KEEP_MS) this.#entries.delete(entry.id);
      else this.#entries.set(entry.id, entry);
    }
    writeFileSync(`${file}.new`, [...this.#entries.values()].map((entry) => `${JSON.stringify(entry)}\n`).join(""), { mode: 0o600 });
    renameSync(`${file}.new`, file);
  }

  /** A `Refusal` from `send` means that nothing was done; any other error leaves that open. */
  once(id: string, send: () => Promise<Result>): Promise<Result> {
    const busy = this.#busy.get(id);
    if (busy) return busy;
    const known = this.#entries.get(id);
    if (known) return known.result ? Promise.resolve(known.result) : Promise.reject(uncertain());
    this.#save({ id, at: this.#now() });
    const sending = this.#send(id, send).finally(() => { this.#busy.delete(id); });
    this.#busy.set(id, sending);
    return sending;
  }

  async #send(id: string, send: () => Promise<Result>): Promise<Result> {
    try {
      const result = await send();
      this.#save({ id, at: this.#now(), result });
      return result;
    } catch (error) {
      if (!(error instanceof Refusal)) throw uncertain();
      this.#save({ id, at: this.#now(), dropped: true });
      throw error;
    }
  }

  #save(entry: Entry): void {
    if (entry.dropped) this.#entries.delete(entry.id);
    else this.#entries.set(entry.id, entry);
    appendFileSync(this.#file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  }
}

import type { Session } from "./types";

type Body = Record<string, unknown>;

/** The gateway answered no. `body` can hold what is open now. */
export class Refused extends Error {
  constructor(message: string, readonly status = 400, readonly body: Body = {}) { super(message); }
}
/** Nobody knows whether the computer got it. */
export class Unreachable extends Error {
  constructor(message = "No connection to the computer.") { super(message); }
}
export class Unpaired extends Error {
  constructor() { super("This phone is no longer paired."); }
}

const READ_MS = 8000;
const WRITE_MS = 20_000;
const RETRY_MS = [0, 1000, 3000];

/** Only the gateway answers in JSON. Anything else comes from a server in between. */
async function answerOf(response: Response): Promise<Body> {
  const body: unknown = await response.json().catch(() => null);
  if (typeof body !== "object" || body === null) throw new Unreachable();
  if (response.status === 401) throw new Unpaired();
  if (!response.ok) throw new Refused("error" in body && typeof body.error === "string" ? body.error : "This did not work.", response.status, body as Body);
  return body as Body;
}

export async function read<T>(path: string): Promise<T> {
  const response = await fetch(path, { signal: AbortSignal.timeout(READ_MS) }).catch(() => { throw new Unreachable(); });
  return await answerOf(response) as T;
}

const post = (path: string, body: string) => fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: AbortSignal.timeout(WRITE_MS) });

/** A code works once, so this is not repeated: without an answer the operator makes a new code. */
export async function pair(code: string, name: string): Promise<Session> {
  const response = await post("/m/api/pair", JSON.stringify({ code, name })).catch(() => { throw new Unreachable(); });
  return await answerOf(response) as unknown as Session;
}

/**
 * Sends what the operator does. The gateway carries out one id once, so an
 * instruction without an answer keeps its id, also when it is sent again by hand.
 */
export class Sender {
  readonly #post: (path: string, body: string) => Promise<Response>;
  readonly #wait: (ms: number) => Promise<void>;
  readonly #unanswered = new Map<string, string>();

  constructor(send = post, wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); })) {
    this.#post = send;
    this.#wait = wait;
  }

  async send(path: string, body: Body): Promise<Body> {
    const key = `${path} ${JSON.stringify(body)}`;
    const id = this.#unanswered.get(key) ?? crypto.randomUUID();
    this.#unanswered.set(key, id);
    for (const ms of RETRY_MS) {
      if (ms) await this.#wait(ms);
      try {
        const answer = await answerOf(await this.#post(path, JSON.stringify({ id, ...body })));
        this.#unanswered.delete(key);
        return answer;
      } catch (error) {
        if (!(error instanceof Refused || error instanceof Unpaired)) continue;
        this.#unanswered.delete(key);
        throw error;
      }
    }
    throw new Unreachable("No answer from the computer. You can send it again, it will not arrive twice.");
  }
}

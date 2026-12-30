import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { Refusal } from "./refusal.ts";
import type { Device, Store } from "./store.ts";
import * as view from "./views.ts";
import { conversationIn, TEXT_LENGTH, type Workspace } from "./workspace.ts";

/** Later than this the operator has other plans, for example after the computer was off. */
const KEEP_MS = 24 * 60 * 60_000;
const MOST = 10;
const BETWEEN = "\n\n";

/** `sending` is saved before it leaves, so a crash cannot send it twice. `held` waits for the operator. */
interface Entry { id: string; device: string; engagement: string; conversation: string; text: string; at: number; state: "waiting" | "sending" | "held"; problem: string | null }

const UNCERTAIN = "It is not certain that this was sent. Check the conversation first.";
const FAILED = "Not sent yet, because the run stopped by an error.";
const OLD = "Not sent, because this waited for more than a day.";

function load(file: string): Entry[] {
  if (!existsSync(file)) return [];
  try {
    const entries = JSON.parse(readFileSync(file, "utf8")) as Entry[];
    return entries.map((entry) => (entry.state === "sending" ? { ...entry, state: "held", problem: UNCERTAIN } : entry));
  } catch {
    console.error("the waiting messages could not be read");
    return [];
  }
}

interface Options { store: Store; workspace: Workspace; file: string; now?: () => number }

/**
 * Messages that a phone wrote while the agent was working. They go out when the
 * run ends, also with every phone locked, and all of a conversation in one go.
 */
export class Queue {
  readonly #store: Store;
  readonly #workspace: Workspace;
  readonly #file: string;
  readonly #now: () => number;
  #entries: Entry[];

  constructor({ store, workspace, file, now = Date.now }: Options) {
    this.#store = store;
    this.#workspace = workspace;
    this.#file = file;
    this.#now = now;
    this.#entries = load(file);
  }

  /** Something may go out by itself soon. */
  get waits(): boolean { return this.#entries.some(({ state }) => state === "waiting"); }

  list(engagement: string) {
    return this.#entries.filter((entry) => entry.engagement === engagement).map(({ id, conversation, text, at, problem }) => ({ id, conversation, text, at, problem }));
  }

  async add(phone: Device, id: string, engagement: string, conversation: string, text: string): Promise<void> {
    await conversationIn(this.#workspace, engagement, conversation);
    const others = this.#entries.filter((entry) => entry.conversation === conversation);
    if (others.length >= MOST) throw new Refusal(409, `There are already ${MOST} messages waiting.`);
    if ([...others.map((entry) => entry.text), text].join(BETWEEN).length > TEXT_LENGTH) throw new Refusal(409, "Together with the other waiting messages this is too long.");
    this.#save([...this.#entries, { id, device: phone.id, engagement, conversation, text, at: this.#now(), state: "waiting", problem: null }]);
  }

  takeBack(engagement: string, conversation: string, id: string): void {
    const entry = this.#entries.find((other) => other.id === id && other.engagement === engagement && other.conversation === conversation);
    if (!entry || entry.state === "sending") throw new Refusal(409, "This message was already sent or deleted.");
    this.#save(this.#entries.filter((other) => other !== entry));
  }

  /** A phone that was removed no longer steers anything. */
  forget(device: string): void {
    if (this.#entries.some((entry) => entry.device === device)) this.#save(this.#entries.filter((entry) => entry.device !== device));
  }

  /** Sends what can go out now. True when that started a run. */
  async flush(): Promise<boolean> {
    const paired = new Set(this.#store.devices().map(({ id }) => id));
    for (const device of new Set(this.#entries.map((entry) => entry.device))) if (!paired.has(device)) this.forget(device);
    const places = new Map(this.#entries.filter(({ state }) => state === "waiting").map(({ engagement, conversation }) => [conversation, engagement]));
    let started = false;
    for (const [conversation, engagement] of places) {
      try {
        started = await this.#send(engagement, conversation) || started;
      } catch (error) {
        // The workspace is off or busy with something else. Nothing left yet, so try again later.
        if (!(error instanceof Refusal)) console.error("a waiting message could not be sent:", error instanceof Error ? error.name : "unknown"); // The message can quote data.
        else if (error.status === 404) this.#mark(this.#waiting(conversation), "held", error.message);
      }
    }
    return started;
  }

  #waiting = (conversation: string) => this.#entries.filter((entry) => entry.conversation === conversation && entry.state === "waiting");

  async #send(engagement: string, conversation: string): Promise<boolean> {
    const { mode, status } = await conversationIn(this.#workspace, engagement, conversation);
    if (status === "busy") { this.#mark(this.#waiting(conversation), "waiting", null); return false; }
    const end = view.runEnd(await this.#workspace.conversation(engagement, conversation));
    if (!end || end.kind === "question") return false;
    // The next run would probably stop by the same error, for example a limit of the model.
    if (end.kind === "failed") { this.#mark(this.#waiting(conversation), "waiting", FAILED); return false; }
    this.#mark(this.#waiting(conversation).filter(({ at }) => this.#now() - at > KEEP_MS), "held", OLD);
    const ids = new Set(this.#waiting(conversation).map(({ id }) => id));
    if (!ids.size) return false;
    this.#mark(this.#waiting(conversation), "sending", null);
    const leaving = () => this.#entries.filter(({ id }) => ids.has(id));
    const phones = new Set(leaving().map(({ device }) => this.#store.devices().find(({ id }) => id === device)?.name ?? "A phone"));
    const log = (action: string) => { for (const phone of phones) this.#store.log(phone, action); };
    try {
      await this.#workspace.run(engagement, conversation, mode, { action: "message", value: leaving().map(({ text }) => text).join(BETWEEN) });
    } catch (error) {
      if (!(error instanceof Refusal)) {
        this.#mark(leaving(), "held", UNCERTAIN);
        log("send queued instruction (failed)");
        return false;
      }
      const later = error.status === 409 || error.status === 503;
      this.#mark(leaving(), later ? "waiting" : "held", later ? null : error.message);
      return false;
    }
    this.#save(this.#entries.filter(({ id }) => !ids.has(id)));
    log("send queued instruction");
    return true;
  }

  #mark(entries: Entry[], state: Entry["state"], problem: string | null): void {
    if (entries.every((entry) => entry.state === state && entry.problem === problem)) return;
    const ids = new Set(entries.map(({ id }) => id));
    this.#save(this.#entries.map((entry) => (ids.has(entry.id) ? { ...entry, state, problem } : entry)));
  }

  #save(entries: Entry[]): void {
    this.#entries = entries;
    writeFileSync(`${this.#file}.new`, `${JSON.stringify(entries)}\n`, { mode: 0o600 });
    renameSync(`${this.#file}.new`, this.#file);
  }
}

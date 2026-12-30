import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { Push } from "./push.ts";
import { Refusal } from "./refusal.ts";
import type { Store } from "./store.ts";
import * as view from "./views.ts";
import type { Workspace } from "./workspace.ts";

const HOUR = 60 * 60_000;
/** Older events are no news, for example after the gateway was off for a night. */
const NEWS_MS = HOUR;
/** An open question keeps the computer awake this long: asleep it could not take the answer. */
const ANSWER_MS = 8 * HOUR;
/** Without an answer from the workspace a run is taken to continue this long. */
const UNKNOWN_MS = 10 * 60_000;
/** The conversations that changed last; what is forgotten here is too old to be news. */
const THREADS = 500;

type Kind = "approval" | "question" | "finished" | "failed";
/** Ids only: this goes to the phone encrypted, but the text on its lock screen depends on `kind` alone. */
interface News { kind: Kind; engagement: string; conversation?: string; tag: string }
interface Waiting { device: string; at: number; until: number; news: News }
/** `mark` changes with the conversation; `event` is the question or run that was told last. */
interface Thread { mark: string; event: string | null; asks?: number }
interface Saved { threads: Record<string, Thread>; approvals: string[]; waiting: Waiting[] }

function load(file: string): Saved {
  try {
    if (existsSync(file)) return { threads: {}, approvals: [], waiting: [], ...JSON.parse(readFileSync(file, "utf8")) as Partial<Saved> };
  } catch { /* It only says what was told before. */ }
  return { threads: {}, approvals: [], waiting: [] };
}

interface Options { store: Store; workspace: Workspace; push: Pick<Push, "send">; file: string; now?: () => number }

/** Looks at the runs itself, so notifications also come with every window closed. */
export class Watch {
  readonly #store: Store;
  readonly #workspace: Workspace;
  readonly #push: Pick<Push, "send">;
  readonly #file: string;
  readonly #now: () => number;
  readonly #saved: Saved;
  #written: string;
  #active = false;
  #seenAt = 0;

  constructor({ store, workspace, push, file, now = Date.now }: Options) {
    this.#store = store;
    this.#workspace = workspace;
    this.#push = push;
    this.#file = file;
    this.#now = now;
    this.#saved = load(file);
    this.#written = JSON.stringify(this.#saved);
  }

  /** `active`: a run needs this computer. `on`: the workspace is there. */
  async look(): Promise<{ active: boolean; on: boolean }> {
    let on = true;
    try {
      this.#active = await this.#read();
      this.#seenAt = this.#now();
    } catch (error) {
      on = !(error instanceof Refusal && error.status === 503);
      if (this.#now() - this.#seenAt > UNKNOWN_MS) this.#active = false;
    }
    this.#save();
    await this.#deliver();
    return { active: this.#active, on };
  }

  async #read(): Promise<boolean> {
    let active = false;
    for (const [engagement, status] of await this.#engagements()) {
      const { conversations } = view.engagementStatus(status);
      for (const entry of conversations) {
        const thread = await this.#thread(engagement, String(entry.id), String(entry.status), String(entry.updatedAt));
        active ||= thread.mark === "busy" || (thread.asks !== undefined && this.#now() - thread.asks < ANSWER_MS);
      }
      await this.#approvals(engagement);
    }
    return active;
  }

  async #status(engagement: string): Promise<unknown> {
    const raw = await this.#workspace.conversations(engagement);
    if (!Array.isArray((raw as { conversations?: unknown } | null)?.conversations)) throw new Error("no conversations");
    return raw;
  }

  /** The backend works on one engagement at a time, and every engagement knows which. */
  async #engagements(): Promise<Array<[id: string, status: unknown]>> {
    const { engagements } = view.engagements(await this.#workspace.engagements()) as { engagements: Array<{ id?: unknown; name?: unknown }> };
    const first = engagements[0];
    if (!first) return [];
    const status = await this.#status(String(first.id));
    const { activeEngagement, blocked } = view.engagementStatus(status) as { activeEngagement?: unknown; blocked?: unknown };
    const works = typeof activeEngagement === "string" ? engagements.filter(({ name }) => name === activeEngagement) : blocked ? [] : engagements;
    return Promise.all(works.map(async (entry) => [String(entry.id), entry === first ? status : await this.#status(String(entry.id))]));
  }

  async #thread(engagement: string, id: string, status: string, updatedAt: string): Promise<Thread> {
    const last = this.#saved.threads[id];
    const mark = status === "busy" ? "busy" : `${status} ${updatedAt}`;
    if (last?.mark === mark) return last;
    const event = last?.event ?? null;
    // An old conversation has no news, so there is no need to read all of it.
    if (mark === "busy" || this.#now() - Date.parse(updatedAt) > ANSWER_MS) return this.#remember(id, { mark, event });
    const raw = await this.#workspace.conversation(engagement, id);
    const end = view.runEnd(raw);
    if (!end) return { mark: "busy", event }; // It started again in the meantime.
    const at = end.at ?? Date.parse(updatedAt);
    if (end.kind && end.id !== event && this.#now() - at < NEWS_MS) this.#tell({ kind: end.kind, engagement, conversation: id, tag: id }, 24 * HOUR);
    // Read a moment too early, an ended run looks like one that somebody stopped. Then the next change counts.
    return this.#remember(id, { mark, event: end.kind ? end.id : event, ...(end.kind === "question" && { asks: at }) });
  }

  #remember(id: string, thread: Thread): Thread {
    const { [id]: _, ...others } = this.#saved.threads;
    this.#saved.threads = Object.fromEntries([...Object.entries(others), [id, thread]].slice(-THREADS));
    return thread;
  }

  async #approvals(engagement: string): Promise<void> {
    const open = view.approvals(await this.#workspace.approvals(engagement), this.#now());
    for (const { id, expiresAt } of open) {
      if (!this.#saved.approvals.includes(id)) this.#tell({ kind: "approval", engagement, tag: id }, expiresAt - this.#now());
    }
    this.#saved.approvals = open.map(({ id }) => id);
  }

  #tell(news: News, ms: number): void {
    for (const { id, push } of this.#store.devices()) if (push) this.#saved.waiting.push({ device: id, at: this.#now(), until: this.#now() + ms, news });
  }

  async #deliver(): Promise<void> {
    const now = this.#now();
    const waiting = this.#saved.waiting;
    if (!waiting.length) return;
    // Saved as told before it leaves, so a crash cannot make it arrive twice.
    this.#saved.waiting = [];
    this.#save();
    const kept = await Promise.all(waiting.map(async (entry) => {
      const { device, at, until, news } = entry;
      const push = this.#store.devices().find(({ id }) => id === device)?.push;
      if (!push || now >= until || now - at >= NEWS_MS) return [];
      const topic = createHash("sha256").update(news.tag).digest("base64url").slice(0, 32);
      const result = await this.#push.send(push, news, { ttl: Math.ceil((until - now) / 1000), topic });
      if (result === "gone") this.#store.setPush(device, null, push.endpoint);
      return result === "later" ? [entry] : [];
    }));
    this.#saved.waiting.push(...kept.flat());
    this.#save();
  }

  #save(): void {
    const text = JSON.stringify(this.#saved);
    if (text === this.#written) return;
    writeFileSync(`${this.#file}.new`, `${text}\n`, { mode: 0o600 });
    renameSync(`${this.#file}.new`, this.#file);
    this.#written = text;
  }
}

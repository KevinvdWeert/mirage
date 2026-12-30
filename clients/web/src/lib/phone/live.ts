import { addOlder, applySnapshot, applyUpdate, type Feed } from "./feed";
import { read, Refused, Sender, Unpaired } from "./send";
import type { Approval, EngagementStatus, Page, Snapshot, SpecialistDetails, StepDetails, Update } from "./types";

const POLL_MS = 5000;
const RETRY_MS = 1000;
/** After a shorter look at another app, what is on screen still counts as new. */
const OLD_MS = 5000;
/** A stream of a run that ended says so. When it does not within this time, it is dead. */
const SILENT_MS = 15_000;

interface Stream { addEventListener(type: string, listener: (event: Event) => void): void; close(): void }
interface Connection {
  get: (path: string) => Promise<unknown>;
  send: (path: string, body: Record<string, unknown>) => Promise<Record<string, unknown>>;
  stream: (path: string) => Stream;
}

export interface LiveState {
  status: EngagementStatus | null;
  feed: Feed | null;
  approvals: Approval[];
  /** The runs that may do everything without asking. */
  allowedRuns: string[];
  /** When the computer last answered. */
  seenAt: number | null;
  /** False when the screen may show something old. */
  fresh: boolean;
  /** Why it is not fresh. */
  problem: string | null;
  /** What went wrong with the last thing the operator did. */
  error: string | null;
  busy: boolean;
  /** The computer first wants to know that it is the owner of the phone. */
  confirming: boolean;
}

const EMPTY: LiveState = { status: null, feed: null, approvals: [], allowedRuns: [], seenAt: null, fresh: true, problem: null, error: null, busy: false, confirming: false };
const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong.");

function browser(): Connection {
  const sender = new Sender();
  return { get: read, send: (path, body) => sender.send(path, body), stream: (path) => new EventSource(path) };
}

/**
 * One conversation, kept up to date over a connection that comes and goes. The
 * regular question to the computer also proves that the live stream still works.
 */
export class Live {
  state = EMPTY;
  readonly #engagement: string;
  readonly #conversation: string | null;
  readonly #net: Connection;
  readonly #listeners = new Set<() => void>();
  #onUnpaired = () => {};
  #timer: ReturnType<typeof setTimeout> | undefined;
  #stream: Stream | null = null;
  #heardAt = 0;
  #awake = false;
  /** Answers to an earlier turn are ignored. */
  #turn = 0;
  #onConfirmed: (done: boolean) => void = () => {};
  /** `updatedAt` of the conversation on screen. */
  #version: string | null = null;

  constructor(engagement: string, conversation: string | null, net: Connection = browser()) {
    this.#engagement = `/m/api/engagements/${engagement}`;
    this.#conversation = conversation && `${this.#engagement}/conversations/${conversation}`;
    this.#net = net;
  }

  subscribe = (listener: () => void) => { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; };
  getState = () => this.state;
  #set(change: Partial<LiveState>): void {
    this.state = { ...this.state, ...change };
    for (const listener of this.#listeners) listener();
  }

  follows = (conversation: string) => this.#conversation?.endsWith(`/${conversation}`) ?? false;

  // ── Connection ────────────────────────────────────────────────

  start(onUnpaired: () => void = () => {}): void {
    this.#onUnpaired = onUnpaired;
    this.#awake = true;
    void this.#refresh();
  }

  stop(): void {
    this.sleep();
    this.confirmed(false);
  }

  /** The app went to the background, where a phone cuts connections anyway. */
  sleep(): void {
    this.#awake = false;
    this.#turn++;
    clearTimeout(this.#timer);
    this.#unfollow();
  }

  /** The app is on screen again, or the network is back. */
  wake(): void {
    this.sleep();
    this.#awake = true;
    if (this.state.seenAt !== null && Date.now() - this.state.seenAt >= OLD_MS) this.#set({ fresh: false, problem: null });
    this.#version = null;
    void this.#refresh();
  }

  lost(): void {
    if (this.#awake) this.#fail(new Error("No connection."));
  }

  #later(ms: number): void {
    clearTimeout(this.#timer);
    if (this.#awake) this.#timer = setTimeout(() => void this.#refresh(), ms);
  }

  async #refresh(): Promise<void> {
    const turn = ++this.#turn;
    try {
      const [status, { approvals, allowedRuns }] = await Promise.all([
        this.#net.get(this.#engagement) as Promise<EngagementStatus>,
        this.#net.get(`${this.#engagement}/approvals`) as Promise<{ approvals: Approval[]; allowedRuns: string[] }>,
      ]);
      const listed = status.conversations.find(({ id }) => this.follows(id));
      const { feed, fresh } = this.state;
      if (listed?.status !== "busy" && Date.now() - this.#heardAt >= SILENT_MS) this.#unfollow();
      const current = feed && fresh && (this.#stream !== null || (!feed.running && listed?.status !== "busy" && listed?.updatedAt === this.#version));
      const snapshot = this.#conversation && !current ? await this.#net.get(this.#conversation) as Snapshot : null;
      if (turn !== this.#turn) return;
      this.#set({ status, approvals, allowedRuns, seenAt: Date.now(), fresh: true, problem: null, ...(snapshot && { feed: applySnapshot(this.state.feed, snapshot) }) });
      if (snapshot) this.#version = listed?.updatedAt ?? null;
      if (this.state.feed?.running) this.#follow();
      this.#later(POLL_MS);
    } catch (error) {
      if (turn === this.#turn) this.#fail(error);
    }
  }

  #fail(error: unknown): void {
    this.#unfollow();
    if (error instanceof Unpaired) { this.#forget(); return; }
    this.#set({ fresh: false, problem: messageOf(error) });
    this.#later(POLL_MS);
  }

  #forget(): void {
    this.stop();
    this.#set(EMPTY);
    this.#onUnpaired();
  }

  #follow(): void {
    if (this.#stream || !this.#awake || !this.#conversation) return;
    const stream = this.#net.stream(`${this.#conversation}/stream`);
    this.#stream = stream;
    this.#heardAt = Date.now();
    const on = (type: string, show: (feed: Feed | null, data: unknown) => Feed) => stream.addEventListener(type, (event) => {
      if (this.#stream !== stream) return;
      this.#heardAt = Date.now();
      this.#set({ feed: show(this.state.feed, JSON.parse((event as MessageEvent<string>).data)), seenAt: Date.now() });
      if (type !== "idle") return;
      this.#unfollow();
      // The list still shows how it was before the run ended.
      this.#later(RETRY_MS);
    });
    on("update", (feed, data) => applyUpdate(feed, data as Update));
    on("idle", (feed, data) => applySnapshot(feed, data as Snapshot));
    stream.addEventListener("error", () => {
      if (this.#stream !== stream) return;
      this.#unfollow();
      this.#later(RETRY_MS);
    });
  }

  #unfollow(): void {
    this.#stream?.close();
    this.#stream = null;
  }

  // ── What the operator does ────────────────────────────────────

  dismissError = () => this.#set({ error: null });

  /** The face or finger check worked, or the operator called it off. */
  confirmed = (done: boolean) => this.#onConfirmed(done);

  /** Do it, and once more after a check when the computer asks for that. False when it was called off. */
  async #confirmed(work: () => Promise<void>): Promise<boolean> {
    try {
      await work();
      return true;
    } catch (error) {
      if (!(error instanceof Refused) || error.body.check !== true) throw error;
    }
    const done = await new Promise<boolean>((resolve) => { this.#onConfirmed = resolve; this.#set({ confirming: true }); });
    this.#set({ confirming: false });
    if (done) await work();
    return done;
  }

  /** Do one thing at a time. True when the computer did it. */
  async #act(work: () => Promise<void>): Promise<boolean> {
    if (this.state.busy) return false;
    this.#set({ busy: true, error: null });
    try {
      return await this.#confirmed(work);
    } catch (error) {
      if (error instanceof Unpaired) { this.#forget(); return false; }
      this.#set({ error: messageOf(error) });
      if (error instanceof Refused) this.#showOpen(error.body);
      return false;
    } finally {
      this.#set({ busy: false });
    }
  }

  /** A refusal because of something newer comes with what is open now. */
  #showOpen({ question, approvals }: Record<string, unknown>): void {
    this.#turn++;
    if (question !== undefined && this.state.feed) this.#set({ feed: { ...this.state.feed, question: question as Feed["question"] } });
    if (Array.isArray(approvals)) this.#set({ approvals: approvals as Approval[] });
    this.#version = null;
    this.#later(RETRY_MS);
  }

  #run(action: "message" | "answer" | "resume", body: Record<string, unknown>): Promise<boolean> {
    return this.#act(async () => {
      const { runId } = await this.#net.send(`${this.#conversation}/${action}`, body);
      this.#turn++; // An answer that is on its way does not know about this run.
      const { feed } = this.state;
      if (feed) this.#set({ feed: { ...feed, running: true, runId: typeof runId === "string" ? runId : null, question: null, canResume: false, failure: null } });
      this.#follow();
      this.#later(POLL_MS);
    });
  }

  message = (text: string) => this.#run("message", { text });
  /** Puts a message in line for when the run ends. */
  wait = (text: string) => this.#act(async () => {
    await this.#net.send(`${this.#conversation}/waiting`, { text });
    void this.#refresh();
  });

  takeBack = (id: string) => this.#act(async () => {
    await this.#net.send(`${this.#conversation}/waiting/back`, { waiting: id });
    this.#turn++;
    const { status } = this.state;
    if (status) this.#set({ status: { ...status, waiting: status.waiting?.filter((entry) => entry.id !== id) } });
    this.#later(POLL_MS);
  });

  answer = (questionId: string, answer: string | string[]) => this.#run("answer", { questionId, answer });
  resume = () => this.#run("resume", {});

  halt = () => this.#act(async () => {
    const snapshot = await this.#net.get(this.#conversation!) as Snapshot;
    this.#set({ feed: applySnapshot(this.state.feed, snapshot) });
    if (snapshot.running && snapshot.runId) await this.#net.send(`${this.#conversation}/stop`, { runId: snapshot.runId });
  });

  decide = (id: string, decision: "allow" | "deny") => this.#act(async () => {
    await this.#net.send(`${this.#engagement}/approvals/${id}`, { decision });
    this.#turn++;
    this.#set({ approvals: this.state.approvals.filter((entry) => entry.id !== id) });
    this.#later(POLL_MS);
  });

  /** Allow everything for the rest of this run, or ask again. */
  allowRun = (runId: string, allow: boolean) => this.#act(async () => {
    await this.#net.send(`${this.#conversation}/allow-run`, { runId, allow });
    this.#turn++;
    const { approvals, allowedRuns } = this.state;
    const others = allowedRuns.filter((entry) => entry !== runId);
    this.#set(allow ? { allowedRuns: [...others, runId], approvals: approvals.filter((entry) => entry.runId !== runId) } : { allowedRuns: others });
    this.#later(POLL_MS);
  });

  older = () => this.#act(async () => {
    const first = this.state.feed?.items[0]?.id;
    if (!first) return;
    const page = await this.#net.get(`${this.#conversation}?before=${encodeURIComponent(first)}`) as Page;
    // Meanwhile the conversation may have been loaded anew, from another message on.
    if (this.state.feed?.items[0]?.id === first) this.#set({ feed: addOlder(this.state.feed, page) });
  });

  step = (id: string) => this.#net.get(`${this.#conversation}/step?id=${encodeURIComponent(id)}`) as Promise<StepDetails>;
  specialist = (id: string) => this.#net.get(`${this.#conversation}/step?id=${encodeURIComponent(id)}`) as Promise<SpecialistDetails>;
}

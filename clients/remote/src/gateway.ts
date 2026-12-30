import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Journal } from "./journal.ts";
import { noticePage, pagePolicy, scriptHashes } from "./page.ts";
import { cleanName, type Pairing } from "./pairing.ts";
import { Checks } from "./passkey.ts";
import { parseSubscription } from "./push.ts";
import type { Queue } from "./queue.ts";
import { Refusal } from "./refusal.ts";
import { type Device, SESSION_MS, type Store } from "./store.ts";
import * as view from "./views.ts";
import { UUID } from "./views.ts";
import { APP_FILES, type AppFile, conversationIn, type RunAction, TEXT_LENGTH, type Workspace } from "./workspace.ts";

const COOKIE = "__Host-mirage_remote";
const BODY_BYTES = 64 * 1024;
const HEARTBEAT_MS = 15_000;

/** Plain characters only: no escapes, so an address has one meaning everywhere. */
const TARGET = /^(\/[\w.~/-]{0,500})(?:\?([\w.~%!'()*=-]{1,1000}))?$/;
const ASSET = /^\/_next\/static\/((?:chunks|css|media)\/[\w~-]+(?:[.][\w~-]+)*\.(?:js|css|woff2|svg|png|ico))$/;
const isAppFile = (name: string): name is AppFile => Object.hasOwn(APP_FILES, name);
const ENGAGEMENT = "/m/api/engagements/([A-Za-z0-9_-]{1,64})";
const THREAD = `${ENGAGEMENT}/conversations/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})`;

const BASE_HEADERS = { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-frame-options": "DENY", "cross-origin-resource-policy": "same-origin" };
const DATA_POLICY = "default-src 'none'; frame-ancestors 'none'";
/** The service worker is a script of its own, with its own policy. */
const WORKER_HEADERS = { "content-security-policy": "default-src 'none'; connect-src 'self'; img-src 'self'; frame-ancestors 'none'", "service-worker-allowed": "/m" };

type Body = Record<string, unknown>;
interface Options { store: Store; pairing: Pairing; queue: Queue; journal: Journal; workspace: Workspace; /** Phones check with this that a notification is ours. */ pushKey: string; now?: () => number }
interface Call { phone: Device; token: string; ids: string[]; request: IncomingMessage; response: ServerResponse }
interface Read { path: RegExp; /** The one query field this address takes. */ query?: string; required?: true; read: (call: Call, value: string | null) => Promise<unknown> }
/** `steers` marks what makes the agent do something. That needs a recent passkey check, if the phone has one. */
interface Write { path: RegExp; fields: string[]; write: (call: Call, body: Body) => { action: string; steers?: boolean; send: () => Promise<Body> } }

const exactly = (path: string) => new RegExp(`^${path}$`);
const invalid = (message: string) => new Refusal(400, message);

function writeId(body: Body): string {
  if (typeof body.id !== "string" || !UUID.test(body.id)) throw invalid("Invalid request.");
  return body.id;
}

function instruction(text: unknown): string {
  if (typeof text !== "string" || !text.trim()) throw invalid("Write an instruction first.");
  if (text.length > TEXT_LENGTH) throw invalid("This instruction is too long.");
  return text;
}

/** The only door between a phone and the workspace. */
export class Gateway {
  readonly #store: Store;
  readonly #pairing: Pairing;
  readonly #queue: Queue;
  readonly #journal: Journal;
  readonly #workspace: Workspace;
  readonly #pushKey: string;
  readonly #now: () => number;
  readonly #checks: Checks;
  readonly #server: Server;
  readonly #live = new Map<string, Set<AbortController>>();

  constructor({ store, pairing, queue, journal, workspace, pushKey, now = Date.now }: Options) {
    this.#store = store;
    this.#pairing = pairing;
    this.#queue = queue;
    this.#journal = journal;
    this.#workspace = workspace;
    this.#pushKey = pushKey;
    this.#now = now;
    this.#checks = new Checks(now);
    this.#server = createServer({ maxHeaderSize: 16 * 1024, headersTimeout: 10_000, requestTimeout: 20_000 }, (request, response) => void this.#handle(request, response));
  }

  async listen(port: number): Promise<number> {
    await new Promise<void>((resolve, reject) => {
      this.#server.once("error", reject);
      // Tailscale forwards to this address. Other computers never reach it directly.
      this.#server.listen(port, "127.0.0.1", resolve);
    });
    return (this.#server.address() as AddressInfo).port;
  }

  async close(): Promise<void> {
    for (const id of this.#live.keys()) this.#hangUp(id);
    await new Promise<void>((resolve) => { this.#server.close(() => resolve()); this.#server.closeAllConnections(); });
  }

  // ── Asked for on the computer itself ──────────────────────────

  confirm(id: string): Device | null {
    const waiting = this.#pairing.take(id);
    if (!waiting) return null;
    const device = this.#store.add(waiting.name, waiting.tokenHash);
    this.#store.log(device.name, "paired");
    return device;
  }

  remove(id: string): boolean {
    const name = this.#store.devices().find((device) => device.id === id)?.name;
    if (!this.#store.remove(id)) return false;
    this.#hangUp(id);
    this.#queue.forget(id);
    if (name) this.#store.log(name, "removed");
    return true;
  }

  #hangUp(id: string): void {
    for (const connection of this.#live.get(id) ?? []) connection.abort();
    this.#live.delete(id);
  }

  // ── What a phone may ask ──────────────────────────────────────

  readonly #reads: Read[] = [
    { path: exactly("/m/api/engagements"), read: async () => view.engagements(await this.#workspace.engagements()) },
    { path: exactly("/m/api/usage"), read: async () => view.usage(await this.#workspace.usage()) },
    { path: exactly("/m/api/notifications"), read: async ({ phone }) => ({ key: this.#pushKey, endpoint: phone.push?.endpoint ?? null }) },
    { path: exactly("/m/api/passkey"), read: async ({ phone }) => ({ credential: phone.passkey?.id ?? null, challenge: this.#checks.challenge(phone.id), phone: phone.id, name: phone.name }) },
    { path: exactly(ENGAGEMENT), read: async ({ ids: [e] }) => ({ ...view.engagementStatus(await this.#workspace.conversations(e!)), waiting: this.#queue.list(e!) }) },
    { path: exactly(`${ENGAGEMENT}/plan`), read: async ({ ids: [e] }) => view.plan(await this.#workspace.plan(e!)) },
    { path: exactly(`${ENGAGEMENT}/findings`), read: async ({ ids: [e] }) => view.findings(await this.#workspace.findings(e!)) },
    { path: exactly(`${ENGAGEMENT}/approvals`), read: async ({ ids: [e] }) => {
      const [approvals, allowedRuns] = await Promise.all([this.#openApprovals(e!), this.#workspace.allowedRuns(e!)]);
      return { approvals, allowedRuns: view.allowedRuns(allowedRuns) };
    } },
    { path: exactly(THREAD), query: "before", read: async ({ ids: [e, t] }, before) => view.conversation(await this.#workspace.conversation(e!, t!), before) },
    { path: exactly(`${THREAD}/step`), query: "id", required: true, read: async ({ ids: [e, t] }, id) => view.step(await this.#workspace.conversation(e!, t!), id!) },
  ];

  readonly #writes: Write[] = [
    { path: exactly(`${THREAD}/message`), fields: ["id", "text"], write: ({ ids: [e, t] }, { text }) => {
      const value = instruction(text);
      return { action: "send instruction", steers: true, send: () => this.#run(e!, t!, { action: "message", value }) };
    } },
    { path: exactly(`${THREAD}/waiting`), fields: ["id", "text"], write: ({ phone, ids: [e, t] }, body) => {
      const id = writeId(body), text = instruction(body.text);
      return { action: "queue instruction", steers: true, send: async () => { await this.#queue.add(phone, id, e!, t!, text); return { ok: true }; } };
    } },
    { path: exactly(`${THREAD}/waiting/back`), fields: ["id", "waiting"], write: ({ ids: [e, t] }, { waiting }) => {
      if (typeof waiting !== "string" || !UUID.test(waiting)) throw invalid("Invalid request.");
      return { action: "take instruction back", send: async () => { this.#queue.takeBack(e!, t!, waiting); return { ok: true }; } };
    } },
    { path: exactly(`${THREAD}/answer`), fields: ["id", "questionId", "answer"], write: ({ ids: [e, t] }, { questionId, answer }) => {
      const answers = Array.isArray(answer) ? answer as unknown[] : [answer];
      const valid = answers.length > 0 && answers.length <= 20 && answers.every((entry) => typeof entry === "string" && entry.trim() && entry.length <= TEXT_LENGTH);
      if (typeof questionId !== "string" || !valid) throw invalid("Choose an answer first.");
      return { action: "answer question", steers: true, send: () => this.#answer(e!, t!, questionId, answer as string | string[]) };
    } },
    { path: exactly(`${THREAD}/resume`), fields: ["id"], write: ({ ids: [e, t] }) => ({ action: "resume run", steers: true, send: () => this.#run(e!, t!, { action: "resume" }) }) },
    { path: exactly(`${THREAD}/stop`), fields: ["id", "runId"], write: ({ ids: [e, t] }, { runId }) => {
      if (typeof runId !== "string" || !UUID.test(runId)) throw invalid("Invalid request.");
      return { action: "stop run", send: () => this.#stop(e!, t!, runId) };
    } },
    { path: exactly(`${THREAD}/allow-run`), fields: ["id", "runId", "allow"], write: ({ ids: [e, t] }, { runId, allow }) => {
      if (typeof runId !== "string" || !UUID.test(runId) || typeof allow !== "boolean") throw invalid("Invalid request.");
      return { action: allow ? "allow everything in this run" : "ask again in this run", steers: allow, send: async () => { await this.#workspace.allowRun(e!, t!, runId, allow); return { ok: true }; } };
    } },
    { path: exactly(`${ENGAGEMENT}/approvals/([0-9a-f-]{36})`), fields: ["id", "decision"], write: ({ ids: [e, request] }, { decision }) => {
      if (decision !== "allow" && decision !== "deny") throw invalid("Choose allow or deny.");
      return { action: `${decision} action`, steers: decision === "allow", send: () => this.#decide(e!, request!, decision) };
    } },
    { path: exactly("/m/api/notifications"), fields: ["id", "endpoint", "p256dh", "auth"], write: ({ phone }, body) => {
      const push = parseSubscription(body);
      if (!push) throw invalid("Mirage cannot send notifications to this browser.");
      return { action: "turn notifications on", send: async () => { this.#store.setPush(phone.id, push); return { ok: true }; } };
    } },
    { path: exactly("/m/api/notifications/off"), fields: ["id"], write: ({ phone }) => ({ action: "turn notifications off", send: async () => { this.#store.setPush(phone.id, null); return { ok: true }; } }) },
    { path: exactly("/m/api/passkey"), fields: ["id", "credential", "clientData", "authenticatorData", "publicKey"], write: ({ phone }, body) => ({ action: "add passkey", send: async () => {
      if (this.#store.devices().find(({ id }) => id === phone.id)?.passkey) throw new Refusal(409, "This phone already has a passkey. To replace it, remove the phone on the computer and pair it again.");
      const passkey = this.#checks.add(phone.id, body, this.#store.address!);
      if (!passkey) throw new Refusal(403, "The passkey could not be added. Try again.");
      this.#store.setPasskey(phone.id, passkey);
      return { ok: true };
    } }) },
    { path: exactly("/m/api/passkey/check"), fields: ["id", "credential", "clientData", "authenticatorData", "signature"], write: ({ phone }, body) => ({ action: "check passkey", send: async () => {
      if (!phone.passkey || !this.#checks.check(phone.id, phone.passkey, body, this.#store.address!)) throw new Refusal(403, "The check did not work. Try again.");
      return { ok: true };
    } }) },
  ];

  async #run(engagement: string, thread: string, action: RunAction): Promise<Body> {
    const { mode } = await conversationIn(this.#workspace, engagement, thread);
    const { runId } = await this.#workspace.run(engagement, thread, mode, action);
    return { ok: true, ...(typeof runId === "string" && { runId }) };
  }

  async #answer(engagement: string, thread: string, questionId: string, answer: string | string[]): Promise<Body> {
    const read = async () => view.question(await this.#workspace.conversation(engagement, thread));
    const question = await read();
    if (question?.id !== questionId) throw new Refusal(409, "This question is no longer open.", { question });
    const labels = new Set(question.options.map(({ label }) => label));
    const answers = Array.isArray(answer) ? answer : [answer];
    if (Array.isArray(answer) !== question.multiSelect || (!question.allowOther && !answers.every((entry) => labels.has(entry)))) throw invalid("Choose one of the answers.");
    try {
      // The workspace compares the id again, right before it starts the run.
      return await this.#run(engagement, thread, { action: "answer", value: answer, questionId });
    } catch (error) {
      if (error instanceof Refusal && error.status === 409) throw new Refusal(409, error.message, { question: await read().catch(() => null) });
      throw error;
    }
  }

  async #stop(engagement: string, thread: string, runId: string): Promise<Body> {
    try {
      await this.#workspace.stop(engagement, thread, runId);
    } catch {
      // A run that just ended cannot be stopped, which is what was asked for.
      const raw = await this.#workspace.conversation(engagement, thread) as { running?: unknown; runId?: unknown };
      if (raw.running !== false && raw.runId === runId) throw new Refusal(502, "The run did not stop. Try again.");
    }
    return { ok: true };
  }

  async #openApprovals(engagement: string) {
    return view.approvals(await this.#workspace.approvals(engagement), this.#now());
  }

  async #decide(engagement: string, request: string, decision: "allow" | "deny"): Promise<Body> {
    const gone = async (message: string) => new Refusal(409, message, { approvals: await this.#openApprovals(engagement).catch(() => []) });
    if (!(await this.#openApprovals(engagement)).some(({ id }) => id === request)) throw await gone("This request is no longer open.");
    try {
      await this.#workspace.decide(engagement, request, decision);
    } catch (error) {
      if (error instanceof Refusal && error.status !== 503) throw await gone(error.message);
      throw error;
    }
    return { ok: true };
  }

  // ── Requests ──────────────────────────────────────────────────

  async #handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      await this.#route(request, response);
    } catch (error) {
      if (!(error instanceof Refusal)) console.error("request failed:", error instanceof Error ? error.name : "unknown"); // The message can quote data.
      const refusal = error instanceof Refusal ? error : new Refusal(502, "The gateway could not read the answer of the workspace.");
      if (response.headersSent) response.destroy();
      else this.#json(response, refusal.status, { error: refusal.message, ...refusal.detail });
      request.resume();
    }
  }

  async #route(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const { address } = this.#store;
    // A page of another site that points its name at this computer has another host.
    if (!address || request.headers.host !== new URL(address).host) throw new Refusal(421, "Unknown address.");
    const target = TARGET.exec(request.url ?? "");
    if (!target || request.headers.upgrade !== undefined) throw invalid("Invalid request.");
    const [, path = "", query] = target;
    const get = request.method === "GET";

    if (query === undefined) {
      const asset = ASSET.exec(path)?.[1];
      if (get && asset) return this.#send(response, 200, await this.#workspace.asset(asset), { "cache-control": "public, max-age=31536000, immutable", "content-security-policy": DATA_POLICY });
      if (get && path === "/m") return this.#page(response);
      const file = path.slice("/m/".length);
      if (get && path === `/m/${file}` && isAppFile(file)) return this.#send(response, 200, await this.#workspace.appFile(file), { "cache-control": /\.(?:png|webp)$/.test(file) ? "public, max-age=86400" : "no-store", "content-security-policy": DATA_POLICY, ...(file === "sw.js" && WORKER_HEADERS) });
      if (get && path === "/m/api/session") return this.#session(request, response);
      if (request.method === "POST" && path === "/m/api/pair") return this.#pair(request, response);
    }

    const { phone, token } = this.#authenticate(request);
    if (get) {
      if (query === undefined) {
        const live = exactly(`${THREAD}/stream`).exec(path);
        if (live) return this.#follow({ phone, token, ids: live.slice(1), request, response });
      }
      for (const route of this.#reads) {
        const match = route.path.exec(path);
        if (!match) continue;
        const value = this.#queryValue(query, route.query);
        if (route.required && value === null) break;
        return this.#json(response, 200, await route.read({ phone, token, ids: match.slice(1), request, response }, value) as Body);
      }
    } else if (request.method === "POST" && query === undefined) {
      for (const route of this.#writes) {
        const match = route.path.exec(path);
        if (match) return this.#write(route, { phone, token, ids: match.slice(1), request, response });
      }
    }
    throw new Refusal(404, "Not found.");
  }

  async #page(response: ServerResponse): Promise<void> {
    const show = (status: number, html: string, scripts: string[]) => this.#send(response, status, { type: "text/html; charset=utf-8", body: Buffer.from(html) }, { "cache-control": "no-store", "content-security-policy": pagePolicy(scripts) });
    try {
      const html = (await this.#workspace.page()).body.toString();
      show(200, html, ["'self'", ...scriptHashes(html)]);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      show(error.status, noticePage(error.message), ["'none'"]);
    }
  }

  #queryValue(query: string | undefined, name: string | undefined): string | null {
    if (query === undefined) return null;
    const value = name !== undefined && query.startsWith(`${name}=`) ? query.slice(name.length + 1) : "";
    try {
      if (value && !value.includes("=")) return decodeURIComponent(value);
    } catch { /* Refused below. */ }
    throw new Refusal(404, "Not found.");
  }

  #token(request: IncomingMessage): string | null {
    const values = (request.headers.cookie ?? "").split(";").map((part) => part.trim()).filter((part) => part.startsWith(`${COOKIE}=`)).map((part) => part.slice(COOKIE.length + 1));
    return values.length === 1 && /^[\w-]{43}$/.test(values[0]!) ? values[0]! : null;
  }

  #authenticate(request: IncomingMessage): { phone: Device; token: string } {
    const token = this.#token(request);
    const phone = token && this.#store.find(token);
    if (!phone) throw new Refusal(401, "This phone is not paired.");
    return { phone, token };
  }

  #session(request: IncomingMessage, response: ServerResponse): void {
    const token = this.#token(request);
    const phone = token && this.#store.find(token);
    if (phone) return this.#json(response, 200, { state: "paired", name: phone.name }, this.#cookie(token));
    this.#json(response, 200, { state: token && this.#pairing.isWaiting(token) ? "waiting" : "none" });
  }

  #cookie(token: string) {
    return { "set-cookie": `${COOKIE}=${token}; Path=/; Max-Age=${SESSION_MS / 1000}; Secure; HttpOnly; SameSite=Strict` };
  }

  async #pair(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const body = await this.#body(request, ["code", "name"]);
    const name = cleanName(body.name);
    if (typeof body.code !== "string" || body.code.length > 20) throw invalid("Enter the code from the computer.");
    if (!name) throw invalid("Give this phone a name.");
    const token = this.#pairing.redeem(body.code, name);
    if (!token) throw new Refusal(403, "This code does not work. Make a new one on the computer.");
    this.#json(response, 200, { state: "waiting" }, this.#cookie(token));
  }

  async #write(route: Write, call: Call): Promise<void> {
    const body = await this.#body(call.request, route.fields);
    // Reading can take a while; the phone may have been removed since.
    const { phone } = this.#authenticate(call.request);
    const id = writeId(body);
    const { action, steers, send } = route.write(call, body);
    const result = await this.#journal.once(`${phone.id}:${id}`, async () => {
      // In here, because a repeat of something that was already sent needs no check.
      if (steers && phone.passkey && !this.#checks.isFresh(phone.id)) throw new Refusal(403, "Confirm first that it is you.", { check: true });
      try {
        const answer = await send();
        this.#store.log(phone.name, action);
        return answer;
      } catch (error) {
        this.#store.log(phone.name, `${action} (failed)`);
        throw error;
      }
    });
    this.#json(call.response, 200, result);
  }

  /** The JSON body of a write by our own page, with these fields and no others. */
  async #body(request: IncomingMessage, fields: string[]): Promise<Body> {
    if (request.headers.origin !== this.#store.address) throw new Refusal(403, "This request did not come from the app.");
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers["content-type"] ?? "")) throw new Refusal(415, "Expected JSON.");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size <= BODY_BYTES) chunks.push(chunk);
    }
    if (size > BODY_BYTES) throw new Refusal(413, "This is too long.");
    let body: unknown;
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw invalid("Invalid request."); }
    if (typeof body !== "object" || body === null || Array.isArray(body) || Object.keys(body).some((key) => !fields.includes(key))) throw invalid("Invalid request.");
    return body as Body;
  }

  async #follow({ phone, token, ids: [engagement, thread], response }: Call): Promise<void> {
    const connection = new AbortController();
    const open = this.#live.get(phone.id) ?? new Set();
    this.#live.set(phone.id, open.add(connection));
    response.on("close", () => connection.abort());
    connection.signal.addEventListener("abort", () => response.destroy());
    const heartbeat = setInterval(() => {
      // Watching counts as use, and an expired session stops watching.
      if (!this.#store.find(token)) connection.abort();
      else if (response.headersSent) response.write(": ping\n\n");
    }, HEARTBEAT_MS);
    try {
      const show = liveEvents(this.#workspace.follow(engagement!, thread!, connection.signal));
      for await (const chunk of show) {
        if (!response.headersSent) response.writeHead(200, { ...BASE_HEADERS, "content-type": "text/event-stream", "cache-control": "no-store", "content-security-policy": DATA_POLICY });
        if (!response.write(chunk)) await new Promise((resolve) => { response.once("drain", resolve); response.once("close", resolve); });
      }
      response.end();
    } catch (error) {
      if (!connection.signal.aborted) throw error;
    } finally {
      clearInterval(heartbeat);
      open.delete(connection);
    }
  }

  #json(response: ServerResponse, status: number, body: Body, headers: Record<string, string> = {}): void {
    this.#send(response, status, { type: "application/json", body: Buffer.from(JSON.stringify(body)) }, { "cache-control": "no-store", "content-security-policy": DATA_POLICY, ...headers });
  }

  #send(response: ServerResponse, status: number, { type, body }: { type: string; body: Buffer }, headers: Record<string, string>): void {
    response.writeHead(status, { ...BASE_HEADERS, "content-type": type, "content-length": body.length, ...headers });
    response.end(body);
  }
}

/** The first line opens the connection, before there is any news. */
async function* liveEvents(events: AsyncGenerator<[string, unknown]>): AsyncGenerator<string> {
  const show = view.liveView();
  yield ": open\n\n";
  for await (const [event, raw] of events) {
    const shown = show(event, raw);
    if (shown) yield `event: ${shown.event}\ndata: ${JSON.stringify(shown.data)}\n\n`;
  }
}

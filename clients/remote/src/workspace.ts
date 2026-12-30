import { Refusal } from "./refusal.ts";
import { engagementStatus } from "./views.ts";

const READ_MS = 30_000;
const WRITE_MS = 60_000;
const TYPES: Record<string, string> = { js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", woff2: "font/woff2", svg: "image/svg+xml", png: "image/png", ico: "image/x-icon" };

/** The files that make the page an app on a home screen. */
export const APP_FILES = {
  "manifest.webmanifest": "application/manifest+json", "sw.js": TYPES.js!, "scene.webp": "image/webp",
  "icon-180.png": "image/png", "icon-192.png": "image/png", "icon-512.png": "image/png",
};
export type AppFile = keyof typeof APP_FILES;

export type RunAction =
  | { action: "message"; value: string }
  | { action: "answer"; value: string | string[]; questionId: string }
  | { action: "resume" };

/** The longest instruction that a phone may send. */
export const TEXT_LENGTH = 20_000;

/** The refusal reaches the phone; the workspace writes these for the operator. */
async function refusalOf(response: Response): Promise<Refusal | null> {
  if (![400, 404, 409].includes(response.status)) return null;
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return new Refusal(response.status, typeof body?.error === "string" ? body.error.slice(0, 500) : "The workspace refused this.");
}

const isOff = (error: unknown) => error instanceof TypeError && (error.cause as { code?: string } | undefined)?.code === "ECONNREFUSED";
const off = () => new Refusal(503, "Mirage is not running on the computer.");

/**
 * Every request the gateway can make. There is no method for anything else, and
 * the callers pass checked ids and values, never an address or a header.
 */
export class Workspace {
  readonly #origin: string;
  readonly #readMs: number;

  constructor(origin: string, readMs = READ_MS) { this.#origin = origin; this.#readMs = readMs; }

  engagements = () => this.#read("/api/engagements");
  usage = () => this.#read("/api/usage");
  conversations = (engagement: string) => this.#read(`/api/engagements/${engagement}/conversations`);
  conversation = (engagement: string, thread: string) => this.#read(`/api/engagements/${engagement}/conversations/${thread}`);
  plan = (engagement: string) => this.#read(`/api/engagements/${engagement}/opplan`);
  findings = (engagement: string) => this.#read(`/api/engagements/${engagement}/findings`);
  approvals = (engagement: string) => this.#read(`/api/engagements/${engagement}/approvals`);
  allowedRuns = (engagement: string) => this.#read(`/api/engagements/${engagement}/approvals/run`);

  run = (engagement: string, threadId: string, mode: string, action: RunAction) => this.#write("POST", `/api/engagements/${engagement}/runs`, { threadId, mode, ...action });
  stop = (engagement: string, threadId: string, runId: string) => this.#write("DELETE", `/api/engagements/${engagement}/runs`, { threadId, runId });
  decide = (engagement: string, requestId: string, action: "allow" | "deny") => this.#write("POST", `/api/engagements/${engagement}/approvals`, { request_id: requestId, action });
  allowRun = (engagement: string, threadId: string, runId: string, allow: boolean) => this.#write("POST", `/api/engagements/${engagement}/approvals/run`, { threadId, runId, allow });

  page = () => this.#file("/m", "text/html; charset=utf-8");
  appFile = (file: AppFile) => this.#file(`/m/${file}`, APP_FILES[file]);
  asset = (file: string) => this.#file(`/_next/static/${file}`, TYPES[file.slice(file.lastIndexOf(".") + 1)]!);

  /** The live events of a conversation, as `[event, data]`, until it ends or `signal` stops it. */
  async *follow(engagement: string, thread: string, signal: AbortSignal): AsyncGenerator<[string, unknown]> {
    const response = await this.#get(`/api/engagements/${engagement}/conversations/${thread}/stream`, signal);
    const decoder = new TextDecoder();
    let text = "";
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      text += decoder.decode(chunk, { stream: true });
      for (let end = text.indexOf("\n\n"); end >= 0; end = text.indexOf("\n\n")) {
        const lines = text.slice(0, end).split("\n");
        text = text.slice(end + 2);
        const event = lines.find((line) => line.startsWith("event: "))?.slice(7);
        const data = lines.find((line) => line.startsWith("data: "))?.slice(6);
        if (event && data) yield [event, JSON.parse(data)];
      }
    }
  }

  async #get(path: string, signal: AbortSignal): Promise<Response> {
    let response: Response;
    try {
      response = await fetch(this.#origin + path, { redirect: "error", signal });
    } catch (error) {
      if (isOff(error)) throw off();
      throw new Refusal(502, "Mirage on the computer does not answer.");
    }
    if (response.ok) return response;
    // This is what the workspace says while the agents are off or start again after a crash.
    if (response.status === 502) throw new Refusal(502, "The agents on the computer do not answer. After a crash they start again by themselves.");
    throw (await refusalOf(response)) ?? new Refusal(502, "The workspace could not do this. Try again in a moment.");
  }

  async #read(path: string): Promise<unknown> {
    return (await this.#get(path, AbortSignal.timeout(this.#readMs))).json();
  }

  async #file(path: string, type: string): Promise<{ type: string; body: Buffer }> {
    const response = await this.#get(path, AbortSignal.timeout(this.#readMs));
    return { type, body: Buffer.from(await response.arrayBuffer()) };
  }

  /** A `Refusal` means that nothing was done; after any other error nobody knows. */
  async #write(method: "POST" | "DELETE", path: string, body: object): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await fetch(this.#origin + path, {
        method, redirect: "error", signal: AbortSignal.timeout(WRITE_MS),
        headers: { "content-type": "application/json", origin: this.#origin }, body: JSON.stringify(body),
      });
    } catch (error) {
      throw isOff(error) ? off() : new Error("no answer");
    }
    if (!response.ok) throw (await refusalOf(response)) ?? new Error(`HTTP ${response.status}`);
    return (await response.json()) as Record<string, unknown>;
  }
}

/** An existing conversation. Its mode never comes from the phone. */
export async function conversationIn(workspace: Workspace, engagement: string, id: string): Promise<{ mode: string; status: string }> {
  const { conversations } = engagementStatus(await workspace.conversations(engagement));
  const { mode, status } = conversations.find((entry) => entry.id === id) ?? {};
  if (typeof mode !== "string") throw new Refusal(404, "Conversation not found.");
  return { mode, status: String(status) };
}

import { createServer, type IncomingHttpHeaders, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";

export const THREAD = "11111111-1111-4111-8111-111111111111";
export const BLUE_THREAD = "22222222-2222-4222-8222-222222222222";
export const RUN = "33333333-3333-4333-8333-333333333333";
export const APPROVAL = "44444444-4444-4444-8444-444444444444";
/** Put in every place the phone should never see. */
export const SECRET = "sk-never-on-a-phone";
/** Tool output: only on request. */
export const OUTPUT = "uid=0(root)";

export interface Seen { method: string; url: string; headers: IncomingHttpHeaders; body: unknown }

const tool = (id: string, result = OUTPUT) => ({
  kind: "tool", id, at: 5, tool: "bash", status: "done", result, proxy_api_key: SECRET,
  args: { command: `id ${id}\nsecond line`, api_key: SECRET },
});

function conversation() {
  const items: Array<Record<string, unknown>> = [];
  for (let index = 0; index < 100; index++) items.push({ kind: "agent", id: `text-${index}`, text: `Message ${index}`, raw: SECRET });
  items.push(tool("tool-1"), {
    kind: "specialist", id: "work-1", agent: "recon", title: "Look around", brief: "Look around the target", status: "running",
    steps: [{ kind: "text", id: "work-1-text", text: "On it" }, tool("work-1-tool")], internal: SECRET,
  });
  return {
    items, objectives: [{ id: "O1", title: "Look around", status: "in-progress", phase: "recon", evidence: ["/workspace/noctua/a.txt", "/workspace/noctua/findings/FIND-001.md"], secret: SECRET }],
    question: null as Record<string, unknown> | null, canResume: false, failure: null as string | null, running: true, runId: RUN as string | null, lastRun: { id: RUN, status: "running", endedAt: null as string | null }, state: { proxy_api_key: SECRET },
  };
}

export const QUESTION = {
  id: "call-1", header: "Scope", question: "Which host first?", multiSelect: false, allowOther: false,
  options: [{ label: "Web", description: "The site" }, { label: "Mail", description: "The mail server" }], secret: SECRET,
};

export const approval = (change: Record<string, unknown> = {}) => ({
  kind: "approval_request", request_id: APPROVAL, engagement_name: "noctua", agent_name: "exploit", tool_name: "sliver_generate",
  tool_args_redacted: { os: "linux", token: "***REDACTED***", nested: { a: 1 } }, reason: "C2 implant deployment", run_id: RUN, created_at: Date.now() / 1000,
  matched_rule: { technique_tag: null, tool_pattern: "x", timeout_seconds: 300, default_on_timeout: "deny" }, metadata: { secret: SECRET }, ...change,
});

/** A workspace that answers like the real one, without any agent behind it. */
export async function standIn(t: TestContext) {
  const state = {
    seen: [] as Seen[],
    conversation: conversation(),
    approvals: [approval()] as unknown[],
    allowedRuns: [] as unknown[],
    status: {
      conversations: [
        { id: THREAD, title: "First", mode: "red", status: "busy", updatedAt: "2026-12-29T00:00:00Z", metadata: SECRET },
        { id: BLUE_THREAD, title: "Second", mode: "blue", status: "idle", updatedAt: "2026-12-29T00:00:00Z", metadata: SECRET },
      ], scopeReady: true, blueAvailable: true, blocked: null as string | null, activeEngagement: "noctua" as string | null, asks: true, secret: SECRET,
    },
    /** Replaces the answer to a write. */
    write: null as null | ((response: ServerResponse) => void),
    streams: new Set<ServerResponse>(),
    page: "<title>Mirage</title>",
    /** Send an event to everyone who follows the conversation. */
    emit(event: string, data: unknown) {
      for (const stream of state.streams) stream.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    writes: () => state.seen.filter(({ method }) => method !== "GET"),
    origin: "",
  };
  const answers: Record<string, () => unknown> = {
    "/api/engagements": () => [{ id: "e1", name: "noctua", status: "running", targetType: "web_url", targetValue: "https://noctua.test", workspacePath: "/home/x", userId: "local", updatedAt: "2026-12-29T00:00:00Z", secret: SECRET }],
    "/api/engagements/e1/conversations": () => state.status,
    [`/api/engagements/e1/conversations/${THREAD}`]: () => state.conversation,
    "/api/engagements/e1/opplan": () => ({ objectives: state.conversation.objectives, secret: SECRET }),
    "/api/engagements/e1/findings": () => [{ id: "FIND-001", title: "Open door", severity: "high", description: "It is open", evidence: "seen", attackVector: "Network", affectedAssets: ["web"], discoveredAt: "2026-12-29T00:00:00Z", secret: SECRET }],
    "/api/engagements/e1/approvals": () => state.approvals,
    "/api/engagements/e1/approvals/run": () => ({ runs: state.allowedRuns, secret: SECRET }),
    "/api/usage": () => ({
      limits: { at: 1, windows: [{ key: "5h", name: "5 hours", used: 0.4, resetsAt: 2, secret: SECRET }] },
      gateway: { days: [{ day: "2026-12-29", answers: 1, written: 2, read: 3, secret: SECRET }], models: [{ model: "m", answers: 1, written: 2, read: 3 }] },
      engagements: [{ id: "e1", name: "noctua", answers: 1, written: 2, read: 3, agents: [{ agent: "mirage", answers: 1, written: 2, read: 3 }], secret: SECRET }],
    }),
  };
  const server = createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += chunk;
    const url = request.url ?? "";
    state.seen.push({ method: request.method ?? "", url, headers: request.headers, body: text ? JSON.parse(text) : undefined });
    if (request.method !== "GET") {
      if (state.write) return state.write(response);
      response.writeHead(201, { "content-type": "application/json" });
      return response.end(JSON.stringify({ threadId: THREAD, runId: RUN, secret: SECRET }));
    }
    if (url.endsWith("/stream")) {
      response.writeHead(200, { "content-type": "text/event-stream", "x-secret": SECRET });
      response.write(": ping\n\n");
      state.streams.add(response);
      response.on("close", () => state.streams.delete(response));
      return;
    }
    if (url === "/m") { response.writeHead(200, { "content-type": "text/html", "set-cookie": "a=b", "x-secret": SECRET }); return response.end(state.page); }
    if (/^\/m\/[\w.-]+$/.test(url)) { response.writeHead(200, { "content-type": "text/html", "x-secret": SECRET }); return response.end("file"); }
    if (url.startsWith("/_next/static/")) { response.writeHead(200, { "content-type": "text/html", "x-secret": SECRET }); return response.end("asset"); }
    const answer = answers[url];
    response.writeHead(answer ? 200 : 404, { "content-type": "application/json" });
    response.end(JSON.stringify(answer ? answer() : { error: "Not found" }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  state.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return state;
}

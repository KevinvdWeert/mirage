import { NextRequest } from "next/server";
import { followRun } from "@/lib/workspace-run/follow";
import { diffItems, projectItems } from "@/lib/workspace-run/projection";
import { activeRunId, langGraph, readConversation, requireEngagement, requireThread, respond } from "@/lib/workspace-run/server";
import type { ConversationUpdate, ConversationView } from "@/lib/workspace-run/types";

const FLUSH_MS = 200;
const HEARTBEAT_MS = 15_000;

/**
 * Follow the active run of a conversation as server-sent events: `update` while
 * it runs, then one `idle` with the settled conversation. Watching never starts
 * a run, and closing the connection never cancels one.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string; threadId: string }> }) {
  return respond(async () => {
    const { id, threadId } = await params;
    const engagement = await requireEngagement(id);
    const client = langGraph();
    const thread = await requireThread(client, engagement, threadId);

    const abort = new AbortController();
    req.signal.addEventListener("abort", () => abort.abort());
    const encoder = new TextEncoder();

    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        const write = (chunk: string) => { if (!abort.signal.aborted) controller.enqueue(encoder.encode(chunk)); };
        const send = (event: string, data: unknown) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        const heartbeat = setInterval(() => write(": ping\n\n"), HEARTBEAT_MS);
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const follower = followRun(client, thread.id);
          const projection = await follower.ready;
          const sent = new Map<string, string>();
          let sentObjectives = "";
          const flush = () => {
            timer = undefined;
            const items = projectItems(projection, true);
            const changed = diffItems(sent, items);
            const objectives = JSON.stringify(projection.objectives);
            const update: ConversationUpdate = { items: changed, order: items.map((item) => item.id) };
            if (objectives !== sentObjectives) update.objectives = projection.objectives;
            if (!changed.length && !update.objectives) return;
            sentObjectives = objectives;
            send("update", update);
          };

          if (await activeRunId(client, thread.id)) flush();
          const unsubscribe = follower.subscribe(() => { timer ??= setTimeout(flush, FLUSH_MS); });
          const left = new Promise<void>((resolve) => {
            if (abort.signal.aborted) resolve();
            else abort.signal.addEventListener("abort", () => resolve(), { once: true });
          });
          try {
            await Promise.race([follower.done, left]);
          } finally {
            unsubscribe();
          }
          clearTimeout(timer);
          if (!abort.signal.aborted) {
            const { items, objectives, question, canResume, failure, running, runId: current, lastRun } = await readConversation(client, thread.id);
            // The saved state has no message times; keep the ones just observed.
            const timed = items.map((item) => {
              const at = item.at ?? projection.times.get(item.id);
              return at === undefined ? item : { ...item, at };
            });
            send("idle", { items: timed, objectives, question, canResume, failure, running, runId: current, lastRun } satisfies ConversationView);
          }
        } catch (error) {
          console.error("[workspace] stream failed:", error instanceof Error ? error.message : error);
        } finally {
          clearInterval(heartbeat);
          clearTimeout(timer);
          if (!abort.signal.aborted) controller.close();
        }
      },
      cancel() { abort.abort(); },
    });
    return new Response(body, {
      headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" },
    });
  });
}

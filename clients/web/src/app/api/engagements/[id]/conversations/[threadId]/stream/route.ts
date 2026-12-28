import { NextRequest } from "next/server";
import { STREAM_OPTIONS } from "@decepticon/streaming";
import { applyEvent, createProjection, diffItems, projectItems } from "@/lib/workspace-run/projection";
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
          const openedAt = Date.now();
          const projection = createProjection(await client.threads.getState(thread.id), openedAt);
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

          let runId = await activeRunId(client, thread.id);
          let lastEventId = "0";
          if (runId) flush();
          while (runId && !abort.signal.aborted) {
            try {
              // Replaying from the first event recovers the timing and the
              // specialist steps from before this page was opened.
              for await (const event of client.runs.joinStream(thread.id, runId, {
                signal: abort.signal, cancelOnDisconnect: false, lastEventId, streamMode: STREAM_OPTIONS.streamMode,
              })) {
                if (event.id) lastEventId = event.id;
                applyEvent(projection, event);
                timer ??= setTimeout(flush, FLUSH_MS);
              }
            } catch (error) {
              if (abort.signal.aborted) break;
              console.error("[workspace] stream interrupted:", error instanceof Error ? error.message : error);
            }
            if (abort.signal.aborted) break;
            const next = await activeRunId(client, thread.id);
            if (next !== runId) lastEventId = "0";
            else await new Promise((resolve) => setTimeout(resolve, 1000));
            runId = next;
          }
          clearTimeout(timer);
          if (!abort.signal.aborted) {
            const { items, objectives, question, canResume, running, runId: current } = await readConversation(client, thread.id);
            // The saved state has no message times; keep the ones just observed.
            const timed = items.map((item) => {
              const at = item.at ?? projection.times.get(item.id);
              return at === undefined ? item : { ...item, at };
            });
            send("idle", { items: timed, objectives, question, canResume, running, runId: current } satisfies ConversationView);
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

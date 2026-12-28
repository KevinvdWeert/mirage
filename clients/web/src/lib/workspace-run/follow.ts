import type { Client } from "@langchain/langgraph-sdk";
import { STREAM_OPTIONS } from "@decepticon/streaming";
import { applyEvent, createProjection, type Projection } from "./projection";
import { activeRunId } from "./server";

const RETRY_MS = 1000;

export interface Follower {
  /** Settles once the first state is known; rejects when it cannot be read. */
  ready: Promise<Projection>;
  /** Settles when no run is active any more; rejects when the backend fails. */
  done: Promise<void>;
  subscribe(onChange: () => void): () => void;
}

const followers = new Map<string, Follower>();

/**
 * Follow the active run of a thread, once for everyone who watches it.
 *
 * Joining a run replays it from the first event, tens of megabytes for a long
 * one, and the backend builds that replay in memory for every connection. So
 * all windows share a single connection, and it stays open until the run ends:
 * reloading a page or switching panels costs the backend nothing.
 */
export function followRun(client: Client, threadId: string, retryMs = RETRY_MS): Follower {
  const existing = followers.get(threadId);
  if (existing) return existing;

  const listeners = new Set<() => void>();
  const ready = client.threads.getState(threadId).then((state) => createProjection(state, Date.now()));
  const watch = async () => {
    const projection = await ready;
    let runId = await activeRunId(client, threadId);
    // Replaying from the first event recovers the timing and the specialist
    // steps from before anyone was watching.
    let lastEventId = "0";
    while (runId) {
      try {
        for await (const event of client.runs.joinStream(threadId, runId, {
          cancelOnDisconnect: false, lastEventId, streamMode: STREAM_OPTIONS.streamMode,
        })) {
          if (event.id) lastEventId = event.id;
          applyEvent(projection, event);
          for (const listener of listeners) listener();
        }
      } catch (error) {
        console.error("[workspace] stream interrupted:", error instanceof Error ? error.message : error);
      }
      const next = await activeRunId(client, threadId);
      if (next !== runId) lastEventId = "0";
      else await new Promise((resolve) => setTimeout(resolve, retryMs));
      runId = next;
    }
  };
  const follower: Follower = {
    ready,
    done: watch().finally(() => { followers.delete(threadId); }),
    subscribe(onChange) {
      listeners.add(onChange);
      return () => { listeners.delete(onChange); };
    },
  };
  // Watchers handle these themselves; without any left, nobody has to.
  ready.catch(() => {});
  follower.done.catch(() => {});
  followers.set(threadId, follower);
  return follower;
}

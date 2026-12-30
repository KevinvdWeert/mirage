import path from "node:path";
import { Client } from "@langchain/langgraph-sdk";
import { NextResponse } from "next/server";
import { AuthError, requireAuth } from "@/lib/auth-bridge";
import { isValidEngagementSlug } from "@/lib/engagement-slug";
import { prisma } from "@/lib/prisma";
import { resolveEngagementDir } from "@/lib/workspace";
import { GateError } from "./gate";
import { createProjection, isActive, lastRun, openQuestion, projectItems, runFailure } from "./projection";
import type { ConversationView, RunMode } from "./types";

export const MODE_ASSISTANT = { plan: "soundwave", red: "mirage", blue: "blue_cell" } as const;
const ASSISTANT_MODE: Record<string, RunMode> = {
  soundwave: "plan", mirage: "red", autobot: "blue", blue_cell: "blue",
};

export function langGraph(): Client {
  return new Client({ apiUrl: process.env.LANGGRAPH_API_URL ?? "http://langgraph:2024" });
}

/** Older backends have no Blue agent. */
export async function hasBlue(client: Client): Promise<boolean> {
  return (await client.assistants.search({ graphId: MODE_ASSISTANT.blue, limit: 1 })).length > 0;
}

export interface EngagementRef {
  id: string;
  name: string;
  dir: string;
}

export async function requireEngagement(id: string): Promise<EngagementRef> {
  const { userId } = await requireAuth();
  const engagement = await prisma.engagement.findFirst({ where: { id, userId } });
  if (!engagement) throw new GateError(404, "Engagement not found.");
  if (!isValidEngagementSlug(engagement.name)) throw new GateError(400, "This engagement has an invalid name.");
  const workspace = process.env.WORKSPACE_PATH ?? path.join(process.env.HOME ?? "", ".mirage", "workspace");
  return { id: engagement.id, name: engagement.name, dir: resolveEngagementDir(engagement.name, workspace) };
}

type Metadata = Record<string, unknown>;

export function threadMode(metadata: Metadata): RunMode | null {
  const assistant = metadata.assistantId ?? metadata.mirage_assistant ?? metadata.graph_id;
  return typeof assistant === "string" ? ASSISTANT_MODE[assistant] ?? null : null;
}

/** Load a thread only when it belongs to this engagement. */
export async function requireThread(client: Client, engagement: EngagementRef, threadId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(threadId)) throw new GateError(404, "Conversation not found.");
  const thread = await client.threads.get(threadId).catch((error: unknown) => {
    if (typeof error === "object" && error !== null && "status" in error && error.status === 404) {
      throw new GateError(404, "Conversation not found.");
    }
    throw error;
  });
  const metadata: Metadata = thread.metadata ?? {};
  if (metadata.engagement_name !== engagement.name && metadata.engagement_id !== engagement.id) {
    throw new GateError(404, "Conversation not found.");
  }
  return { id: thread.thread_id, metadata, mode: threadMode(metadata) };
}

const latestRuns = (client: Client, threadId: string) => client.runs.list(threadId, { limit: 5 });

export async function activeRunId(client: Client, threadId: string): Promise<string | null> {
  return (await latestRuns(client, threadId)).find(isActive)?.run_id ?? null;
}

/** A backend that crashed during a run leaves its thread marked busy forever. */
export async function settledStatus<T extends string>(client: Client, threadId: string, status: T): Promise<T | "busy" | "interrupted"> {
  if (status !== "busy") return status;
  return await activeRunId(client, threadId) ? "busy" : "interrupted";
}

export async function readConversation(client: Client, threadId: string): Promise<ConversationView & { state: unknown }> {
  const [state, runs] = await Promise.all([client.threads.getState(threadId), latestRuns(client, threadId)]);
  const runId = runs.find(isActive)?.run_id ?? null;
  const running = runId !== null;
  const projection = createProjection(state, Date.now());
  const question = running ? null : openQuestion(state);
  return {
    state,
    items: projectItems(projection, running),
    objectives: projection.objectives,
    question,
    canResume: !running && !question && (state.next?.length ?? 0) > 0,
    failure: running ? null : runFailure(state),
    running,
    runId,
    lastRun: lastRun(runs),
  };
}

/** Run a route body and turn refusals into messages the operator can act on. */
export async function respond(body: () => Promise<Response>): Promise<Response> {
  try {
    return await body();
  } catch (error) {
    if (error instanceof GateError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof AuthError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    console.error("[workspace]", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "The agent backend did not respond. Check that the stack is running." }, { status: 502 });
  }
}

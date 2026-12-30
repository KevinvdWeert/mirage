import { NextRequest, NextResponse } from "next/server";
import { langGraph, readConversation, requireEngagement, requireThread, respond } from "@/lib/workspace-run/server";
import type { ConversationView } from "@/lib/workspace-run/types";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string; threadId: string }> }) {
  return respond(async () => {
    const { id, threadId } = await params;
    const engagement = await requireEngagement(id);
    const client = langGraph();
    const thread = await requireThread(client, engagement, threadId);
    const { items, objectives, question, canResume, failure, running, runId, lastRun } = await readConversation(client, thread.id);
    return NextResponse.json({ items, objectives, question, canResume, failure, running, runId, lastRun } satisfies ConversationView);
  });
}

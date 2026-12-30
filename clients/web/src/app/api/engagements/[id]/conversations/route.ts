import { NextRequest, NextResponse } from "next/server";
import { GateError, readRuntime, readScope, runtimeWorkspacePath } from "@/lib/workspace-run/gate";
import { hasBlue, langGraph, requireEngagement, respond, settledStatus, threadMode } from "@/lib/workspace-run/server";
import type { WorkspaceStatus } from "@/lib/workspace-run/types";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return respond(async () => {
    const engagement = await requireEngagement((await params).id);
    const client = langGraph();
    const [threads, { binding, asks }, scope, blueAvailable] = await Promise.all([
      client.threads.search({
        metadata: { engagement_name: engagement.name }, sortBy: "updated_at", sortOrder: "desc", limit: 50,
        select: ["thread_id", "metadata", "status", "updated_at"],
      }),
      readRuntime(),
      readScope(engagement.dir),
      hasBlue(client),
    ]);
    let blocked: string | null = null;
    try {
      runtimeWorkspacePath(binding, engagement.name);
    } catch (error) {
      if (!(error instanceof GateError)) throw error;
      blocked = error.message;
    }
    const status: WorkspaceStatus = {
      conversations: await Promise.all(threads.map(async (thread) => {
        const metadata = thread.metadata ?? {};
        return {
          id: thread.thread_id,
          title: typeof metadata.title === "string" && metadata.title ? metadata.title : `Session ${thread.thread_id.slice(0, 8)}`,
          mode: threadMode(metadata),
          status: await settledStatus(client, thread.thread_id, thread.status),
          updatedAt: thread.updated_at,
        };
      })),
      scopeReady: scope.ready,
      blueAvailable,
      blocked,
      activeEngagement: binding.kind === "bound" ? binding.engagement : null,
      asks,
    };
    return NextResponse.json(status);
  });
}

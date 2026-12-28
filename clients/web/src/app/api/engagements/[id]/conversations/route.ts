import { NextRequest, NextResponse } from "next/server";
import { GateError, readRuntimeBinding, readScope, runtimeWorkspacePath } from "@/lib/workspace-run/gate";
import { langGraph, requireEngagement, respond, threadMode } from "@/lib/workspace-run/server";
import type { WorkspaceStatus } from "@/lib/workspace-run/types";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return respond(async () => {
    const engagement = await requireEngagement((await params).id);
    const [threads, binding, scope] = await Promise.all([
      langGraph().threads.search({
        metadata: { engagement_name: engagement.name }, sortBy: "updated_at", sortOrder: "desc", limit: 50,
        select: ["thread_id", "metadata", "status", "updated_at"],
      }),
      readRuntimeBinding(),
      readScope(engagement.dir),
    ]);
    let blocked: string | null = null;
    try {
      runtimeWorkspacePath(binding, engagement.name);
    } catch (error) {
      if (!(error instanceof GateError)) throw error;
      blocked = error.message;
    }
    const status: WorkspaceStatus = {
      conversations: threads.map((thread) => {
        const metadata = thread.metadata ?? {};
        return {
          id: thread.thread_id,
          title: typeof metadata.title === "string" && metadata.title ? metadata.title : `Session ${thread.thread_id.slice(0, 8)}`,
          mode: threadMode(metadata),
          status: thread.status,
          updatedAt: thread.updated_at,
        };
      }),
      scopeReady: scope.ready,
      blueAvailable: false,
      blocked,
      activeEngagement: binding.kind === "bound" ? binding.engagement : null,
    };
    return NextResponse.json(status);
  });
}

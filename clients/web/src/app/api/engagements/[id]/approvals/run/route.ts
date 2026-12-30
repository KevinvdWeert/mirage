import { NextRequest, NextResponse } from "next/server";
import { allowedRuns, allowRun } from "@/lib/approvals";
import { assertWriteRequest, GateError } from "@/lib/workspace-run/gate";
import { activeRunId, langGraph, requireEngagement, requireThread, respond } from "@/lib/workspace-run/server";

type Params = { params: Promise<{ id: string }> };

/** The runs that may do everything without asking. */
export async function GET(_req: NextRequest, { params }: Params) {
  return respond(async () => NextResponse.json({ runs: allowedRuns((await requireEngagement((await params).id)).name) }));
}

/** Allow everything for the rest of one run, or ask again. */
export async function POST(req: NextRequest, { params }: Params) {
  return respond(async () => {
    assertWriteRequest(req.headers);
    const { threadId, runId, allow } = await req.json().catch(() => null) as Record<string, unknown> ?? {};
    if (typeof threadId !== "string" || typeof runId !== "string" || typeof allow !== "boolean") throw new GateError(400, "Invalid request.");
    const engagement = await requireEngagement((await params).id);
    const client = langGraph();
    const thread = await requireThread(client, engagement, threadId);
    // Asking again is always safe; allowing counts only for the run that is on now.
    if (allow && await activeRunId(client, thread.id) !== runId) throw new GateError(409, "This run is over. The next one asks again.");
    allowRun(engagement.name, runId, allow);
    return NextResponse.json({ ok: true });
  });
}

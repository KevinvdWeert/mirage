import { NextRequest, NextResponse } from "next/server";
import { STREAM_OPTIONS } from "@mirage/streaming";
import { allowedRuns, allowRun } from "@/lib/approvals";
import { assertOpenQuestion, assertWriteRequest, GateError, readRuntimeBinding, readScope, runtimeWorkspacePath } from "@/lib/workspace-run/gate";
import { hasBlue, langGraph, MODE_ASSISTANT, readConversation, requireEngagement, requireThread, respond } from "@/lib/workspace-run/server";

type Params = { params: Promise<{ id: string }> };

async function readBody(req: NextRequest): Promise<Record<string, unknown>> {
  const body: unknown = await req.json().catch(() => null);
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new GateError(400, "Invalid request.");
  return body as Record<string, unknown>;
}

/** Start, answer or resume a run. This is the only place the workspace does so. */
export async function POST(req: NextRequest, { params }: Params) {
  return respond(async () => {
    assertWriteRequest(req.headers);
    const { threadId, mode, action, value, questionId } = await readBody(req);
    if (mode !== "plan" && mode !== "red" && mode !== "blue") throw new GateError(400, "Unknown mode.");
    if (action !== "message" && action !== "answer" && action !== "resume") throw new GateError(400, "Unknown action.");

    const engagement = await requireEngagement((await params).id);
    const workspacePath = runtimeWorkspacePath(await readRuntimeBinding(), engagement.name);
    const scope = await readScope(engagement.dir);
    if (mode === "red" && !scope.ready) {
      throw new GateError(409, "Red needs an enforced scope. Create the engagement with a target, or finish planning first.");
    }

    const client = langGraph();
    if (mode === "blue" && !(await hasBlue(client))) throw new GateError(409, "The agent backend has no Blue agent yet. Update the backend first.");
    const assistant = MODE_ASSISTANT[mode];
    const now = new Date().toISOString();
    let target: string;
    let modelOverride: unknown = "";
    /** The run that asked the question which this answers. */
    let asked: string | undefined;
    let payload: { input: Record<string, unknown> } | { command: { resume: unknown; update: Record<string, unknown> } };

    if (typeof threadId === "string") {
      const thread = await requireThread(client, engagement, threadId);
      if (thread.mode !== mode) throw new GateError(409, "This conversation belongs to another mode. Start a new one.");
      if (thread.metadata.workspace_path && thread.metadata.workspace_path !== workspacePath) {
        throw new GateError(409, "This conversation was started in a different workspace and can only be read here.");
      }
      const conversation = await readConversation(client, thread.id);
      if (conversation.running) throw new GateError(409, "The agent is still working. Stop it first or wait.");
      if (action === "answer") {
        assertOpenQuestion(conversation.question, questionId);
        asked = conversation.lastRun?.id;
      }
      if (action === "resume" && !conversation.canResume) throw new GateError(409, "There is nothing to resume.");
      const { values } = conversation.state as { values?: { model_override?: unknown } };
      modelOverride = values?.model_override ?? "";
      target = thread.id;
    } else {
      if (action !== "message") throw new GateError(400, "Choose a conversation first.");
      target = "";
    }

    if (action === "resume") {
      payload = { command: { resume: true, update: { model_override: modelOverride } } };
    } else if (action === "answer") {
      const valid = typeof value === "string" ? value.trim() : Array.isArray(value) && value.length > 0 && value.every((entry) => typeof entry === "string");
      if (!valid) throw new GateError(400, "Choose an answer first.");
      payload = { command: { resume: value, update: { model_override: modelOverride } } };
    } else {
      if (typeof value !== "string" || !value.trim()) throw new GateError(400, "Write an instruction first.");
      payload = { input: { messages: [{ role: "user", content: value }], model_override: modelOverride } };
    }

    // The CLI reads the same keys, so its /resume lists these conversations too.
    const touched = { lastUsed: now };
    if (target) {
      await client.threads.update(target, { metadata: touched });
    } else {
      const thread = await client.threads.create({
        metadata: {
          ...touched, assistantId: assistant, title: String(value).trim().slice(0, 100),
          engagement_name: engagement.name, engagement_id: engagement.id, workspace_path: workspacePath,
        },
      });
      target = thread.thread_id;
    }

    const run = await client.runs.create(target, assistant, {
      ...payload,
      config: {
        configurable: {
          engagement_name: engagement.name,
          workspace_path: workspacePath,
          // Blue only reads, so it gets no target to act on.
          ...(mode !== "blue" && scope.ready && { target_value: scope.target, target_type: "direct_scope", authorization_confirmed: true }),
        },
      },
      ...STREAM_OPTIONS,
      multitaskStrategy: "reject",
    });
    // For the operator a question is a pause, but the backend goes on in a new run.
    if (asked) {
      try {
        if (allowedRuns(engagement.name).includes(asked)) allowRun(engagement.name, run.run_id, true);
      } catch (error) {
        console.error("[workspace] the run asks again:", error instanceof Error ? error.message : error);
      }
    }
    return NextResponse.json({ threadId: target, runId: run.run_id }, { status: 201 });
  });
}

/** Stop a run at its last checkpoint. Never blocked: stopping is always safe. */
export async function DELETE(req: NextRequest, { params }: Params) {
  return respond(async () => {
    assertWriteRequest(req.headers);
    const { threadId, runId } = await readBody(req);
    if (typeof threadId !== "string" || typeof runId !== "string") throw new GateError(400, "Invalid request.");
    const engagement = await requireEngagement((await params).id);
    const client = langGraph();
    const thread = await requireThread(client, engagement, threadId);
    await client.runs.cancel(thread.id, runId, true, "interrupt");
    return NextResponse.json({ ok: true });
  });
}

import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * The requests and decisions that the web and the agent exchange as files; see
 * mirage/middleware/hitl.py. They are outside the workspace, because the
 * commands of the agent can write there.
 */

interface ApprovalRequest {
  kind: "approval_request";
  request_id: string;
  engagement_name: string;
  agent_name: string;
  tool_name: string;
  tool_args_redacted: Record<string, unknown>;
  matched_rule: { technique_tag: string | null; tool_pattern: string | null; timeout_seconds: number; default_on_timeout: string };
  reason: string;
  created_at: number;
  metadata: Record<string, unknown>;
}

interface Decision { requestId: string; action: string; note: string; redirectArgs: object | null }

const folder = () => process.env.MIRAGE_APPROVALS_DIR ?? path.join(process.env.HOME ?? "", ".mirage", "approvals");

/** The lines of a file as objects, without blank or broken ones. */
function readLines(file: string): Record<string, unknown>[] {
  let raw: string;
  try { raw = readFileSync(file, "utf8"); } catch { return []; }
  return raw.split("\n").flatMap((line) => {
    try {
      const value: unknown = JSON.parse(line);
      return typeof value === "object" && value !== null ? [value as Record<string, unknown>] : [];
    } catch { return []; }
  });
}

/** `name` is joined into a path, so callers check first that it is a slug. */
function read(name: string, dir: string) {
  const lines = readLines(path.join(dir, "requests", `${name}.jsonl`));
  const file = path.join(dir, "decisions", `${name}.jsonl`);
  const idsOf = (entries: Record<string, unknown>[], kind: string) => new Set(entries.filter((entry) => entry.kind === kind).map((entry) => entry.request_id));
  return {
    file,
    requests: lines.filter((line) => line.kind === "approval_request" && typeof line.request_id === "string") as unknown as ApprovalRequest[],
    closed: idsOf(lines, "approval_closed"),
    decided: idsOf(readLines(file), "approval_decision"),
  };
}

/** By then the agent has taken the silence for a no. A request without a time counts as late. */
const isLate = ({ created_at: asked, matched_rule: rule }: ApprovalRequest, now: number) => !(now < (asked + rule?.timeout_seconds) * 1000);

export function openRequests(name: string, now = Date.now(), dir = folder()): ApprovalRequest[] {
  const { requests, closed, decided } = read(name, dir);
  return requests.filter((request) => !closed.has(request.request_id) && !decided.has(request.request_id) && !isLate(request, now))
    .sort((a, b) => b.created_at - a.created_at);
}

/** Reads and writes in one go, so that two answers at the same moment do not both count. */
export function decide(name: string, { requestId, action, note, redirectArgs }: Decision, now = Date.now(), dir = folder()): "ok" | "unknown" | "decided" | "ended" {
  const { file, requests, closed, decided } = read(name, dir);
  const request = requests.find((entry) => entry.request_id === requestId);
  if (!request) return "unknown";
  if (decided.has(requestId)) return "decided";
  if (closed.has(requestId) || isLate(request, now)) return "ended";
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const line = { kind: "approval_decision", request_id: requestId, action, operator_note: note, redirect_args: redirectArgs, decided_at: now / 1000 };
  appendFileSync(file, `${JSON.stringify(line)}\n`, { mode: 0o600 });
  return "ok";
}

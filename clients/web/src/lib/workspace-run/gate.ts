import { execFile } from "node:child_process";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { machineScopeTargets } from "@mirage/streaming";
import type { Question } from "./types";

/** A refusal the operator can act on; `status` is the HTTP status to return. */
export class GateError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "GateError";
  }
}

/**
 * Which engagement the agent backend has mounted.
 *
 * The launcher mounts one engagement at /workspace. Every run reads its scope
 * and writes its evidence there, whatever engagement name the client sends, so
 * a run for another engagement would execute under the wrong scope.
 */
export type RuntimeBinding =
  | { kind: "bound"; engagement: string }
  | { kind: "shared" }
  | { kind: "unknown"; reason: string };

type Env = Record<string, string | undefined>;
type Inspect = (container: string) => Promise<string>;

const VARIABLE = "MIRAGE_RUNTIME_ENGAGEMENT";

const inspectContainer: Inspect = async (container) => {
  const { stdout } = await promisify(execFile)(
    "docker",
    ["inspect", container, "--format", "{{range .Config.Env}}{{println .}}{{end}}"],
    { timeout: 5000 },
  );
  return stdout;
};

function toBinding(value: string): RuntimeBinding {
  return value ? { kind: "bound", engagement: value } : { kind: "shared" };
}

/** What the running backend says about itself. */
export interface Runtime { binding: RuntimeBinding; /** Whether its agents ask before a risky action. */ asks: boolean }

/** The agents read this setting the same way; see _make_hitl in middleware_slots.py. */
const isOn = (value: string) => !["", "0", "false", "no", "off"].includes(value.trim().toLowerCase());

/** Read fresh on every call: the launcher can switch engagement at any time. */
export async function readRuntime(env: Env = process.env, inspect: Inspect = inspectContainer): Promise<Runtime> {
  const container = env.MIRAGE_LANGGRAPH_CONTAINER;
  if (container) {
    try {
      const lines = (await inspect(container)).split("\n");
      const valueOf = (name: string) => lines.find((entry) => entry.startsWith(`${name}=`))?.slice(name.length + 1);
      const engagement = valueOf(VARIABLE);
      const binding: RuntimeBinding = engagement === undefined ? { kind: "unknown", reason: "The agent backend does not report its engagement." } : toBinding(engagement.trim());
      return { binding, asks: isOn(valueOf("MIRAGE_HITL__ENABLED") ?? "") };
    } catch {
      return { binding: { kind: "unknown", reason: "The agent backend is not running." }, asks: false };
    }
  }
  const value = env[VARIABLE];
  // This workspace runs in a container, which cannot answer the requests either.
  return { binding: value === undefined ? { kind: "unknown", reason: "The active engagement of the agent backend is not configured." } : toBinding(value.trim()), asks: false };
}

export const readRuntimeBinding = async (env?: Env, inspect?: Inspect): Promise<RuntimeBinding> => (await readRuntime(env, inspect)).binding;

/** The engagement's path inside the backend, or a refusal when it is not mounted. */
export function runtimeWorkspacePath(binding: RuntimeBinding, slug: string): string {
  if (binding.kind === "unknown") throw new GateError(409, `${binding.reason} Start it with: mirage backend ${slug}`);
  if (binding.kind === "shared") return `/workspace/${slug}`;
  if (binding.engagement !== slug) {
    throw new GateError(
      409,
      `The agent backend is working on "${binding.engagement}". To continue here, run: mirage backend ${slug}`,
    );
  }
  return "/workspace";
}

function allowedOrigins(env: Env): Set<string> {
  const port = env.WEB_PORT ?? env.PORT ?? "3000";
  const configured = env.WEB_ALLOWED_ORIGINS ?? `http://localhost:${port},http://127.0.0.1:${port}`;
  return new Set(configured.split(",").map((origin) => origin.trim()).filter(Boolean));
}

/**
 * The dashboard has no login, so any site open in the same browser could post
 * to it. Requiring JSON and a known origin keeps those requests out.
 */
export function assertWriteRequest(headers: Headers, env: Env = process.env): void {
  const origin = headers.get("origin");
  if (!origin || !allowedOrigins(env).has(origin)) throw new GateError(403, "This request did not come from the dashboard.");
  if (!headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new GateError(415, "Expected a JSON request.");
  }
}

/** The same check for routes that build their own error responses. */
export function refuseWrite(headers: Headers): Response | null {
  try {
    assertWriteRequest(headers);
    return null;
  } catch (error) {
    if (error instanceof GateError) return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

/** A client can name the question it shows, so a late answer never reaches the next one. */
export function assertOpenQuestion(open: Question | null, shown: unknown): void {
  if (!open) throw new GateError(409, "This question was already answered.");
  if (shown !== undefined && shown !== open.id) throw new GateError(409, "The agent has asked another question since.");
}

export interface Scope {
  ready: boolean;
  target: string;
}

/** The enforced machine scope of an engagement on disk. */
export async function readScope(engagementDir: string): Promise<Scope> {
  const none: Scope = { ready: false, target: "" };
  const planDir = path.join(engagementDir, "plan");
  const roePath = path.join(planDir, "roe.json");
  try {
    if (!(await lstat(planDir)).isDirectory() || !(await lstat(roePath)).isFile()) return none;
    const roe = JSON.parse(await readFile(roePath, "utf-8")) as unknown;
    const [target] = machineScopeTargets(roe);
    if (!target) return none;
    return { ready: true, target };
  } catch {
    return none;
  }
}

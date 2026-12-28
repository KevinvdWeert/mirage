import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { isIP } from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import { GateError } from "./workspace-run/gate";
import type { SensorEvent, SensorIncident, SensorStatus } from "./blue-sensor-types";

const run = promisify(execFile);
const docker = async (args: string[], options: { env?: NodeJS.ProcessEnv; timeout?: number } = {}) =>
  (await run("docker", args, { timeout: 10_000, maxBuffer: 32 * 1024 * 1024, ...options })).stdout;

const OWN_PORTS = new Set(["18080", "18081", "18083", "18084", "18085"]);
const isDict = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === "string" ? value : "");

/** The sensor passes traffic on, so it may only ever point at this computer. */
export function localService(input: unknown): string {
  const refuse = () => new GateError(400, "Enter a service on this computer, such as 127.0.0.1:3000.");
  if (typeof input !== "string" || !input.trim()) throw refuse();
  const value = input.trim();
  let url: URL;
  try {
    url = new URL(/^\d+$/.test(value) ? `http://127.0.0.1:${value}` : value.includes("://") ? value : `http://${value}`);
  } catch {
    throw refuse();
  }
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) && ["http:", "https:"].includes(url.protocol);
  if (!local || !url.port || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw refuse();
  if (OWN_PORTS.has(url.port)) throw new GateError(400, "This port belongs to the sensor itself. Enter the port of your own service.");
  return url.origin;
}

export async function logFolder(input: unknown): Promise<string> {
  if (input === undefined || input === "") return "";
  if (typeof input !== "string" || !path.isAbsolute(input.trim()) || /[:\0\n]/.test(input)) throw new GateError(400, "Enter the full path of the log folder, such as /var/log/apache2.");
  const folder = path.normalize(input.trim());
  if (!(await stat(folder).catch(() => null))?.isDirectory()) throw new GateError(400, "This log folder does not exist.");
  return folder;
}

/** Starting builds images and can take minutes, so it goes on after the request. */
const shared = globalThis as unknown as { blueSensorStart?: { busy: boolean; error: string } };
const start = () => (shared.blueSensorStart ??= { busy: false, error: "" });

const network = () => process.env.MIRAGE_CORE_NETWORK || "mirage_mirage-net";
const project = () => `${network().replace(/_mirage-net$/, "")}-blue`;
const folder = () => process.env.MIRAGE_BLUE_SENSOR_DIR ?? "";

export async function startSensor({ target, logs, review }: { target: string; logs: string; review: boolean }): Promise<void> {
  if (!folder()) throw new GateError(409, "The sensor can only be started from the desktop app.");
  if (start().busy) throw new GateError(409, "The sensor is already starting.");
  shared.blueSensorStart = { busy: true, error: "" };
  const go = async () => {
    const gateway = (await docker(["network", "inspect", "bridge", "--format", "{{(index .IPAM.Config 0).Gateway}}"])).trim();
    if (isIP(gateway) !== 4) throw new Error("The address of Docker on this computer is unknown.");
    const files = ["compose.runtime.yaml", ...(logs ? ["compose.logs.yaml"] : [])].flatMap((file) => ["-f", path.join(folder(), file)]);
    await docker(["compose", ...files, "-p", project(), "up", "-d", "--build", "--wait", "--wait-timeout", "600"], {
      timeout: 30 * 60_000,
      env: {
        ...process.env, BLUE_TARGET_UPSTREAM: target, ...(logs && { BLUE_TARGET_LOG_DIR: logs }), BLUE_HOST_GATEWAY_IP: gateway,
        MIRAGE_CORE_NETWORK: network(), BLUE_AGENT_URL: review ? "http://langgraph:2024" : "",
      },
    });
  };
  void go().then(() => { shared.blueSensorStart = { busy: false, error: "" }; }, (error: unknown) => {
    const detail = isDict(error) && text(error.stderr) ? text(error.stderr) : error instanceof Error ? error.message : "";
    console.error("[blue]", detail);
    shared.blueSensorStart = { busy: false, error: detail.trim().split("\n").at(-1)?.slice(0, 300) || "The sensor did not start." };
  });
}

/** Stop watching. What was recorded stays in its Docker volumes. */
export async function stopSensor(): Promise<void> {
  if (start().busy) throw new GateError(409, "The sensor is still starting. Wait until it runs.");
  await docker(["compose", "-p", project(), "down"], { timeout: 60_000 });
  shared.blueSensorStart = { busy: false, error: "" };
}

async function ask(base: string, question: string): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetch(new URL(question, base), { signal: AbortSignal.timeout(3000), cache: "no-store" });
    const body: unknown = response.ok ? await response.json() : null;
    return isDict(body) ? body : null;
  } catch {
    return null;
  }
}

async function configured(): Promise<{ target: string; logs: string } | null> {
  if (!folder()) return null;
  try {
    const ids = (await docker(["ps", "-q", "--filter", `label=com.docker.compose.project=${project()}`])).split(/\s+/).filter(Boolean);
    if (!ids.length) return null;
    const containers = JSON.parse(await docker(["inspect", ...ids])) as Array<{ Config: { Env: string[] }; Mounts: Array<{ Type: string; Source: string; Destination: string }> }>;
    const variable = containers.flatMap((entry) => entry.Config.Env ?? []).find((entry) => entry.startsWith("BLUE_TARGET_UPSTREAM="));
    const mount = containers.flatMap((entry) => entry.Mounts ?? []).find((entry) => entry.Destination === "/target-logs" && entry.Type === "bind");
    return { target: variable?.slice("BLUE_TARGET_UPSTREAM=".length) ?? "", logs: mount?.Source ?? "" };
  } catch {
    return null;
  }
}

export async function sensorStatus(): Promise<SensorStatus> {
  const sensor = process.env.BLUE_SENSOR_URL ?? "http://blue-receiver:8082", monitor = process.env.BLUE_MONITOR_URL ?? "http://blue-monitor:8085";
  const [metrics, watch, setup] = await Promise.all([ask(sensor, "/metrics"), ask(monitor, "/metrics"), configured()]);
  const base = { controllable: Boolean(folder()), starting: start().busy, error: start().error, target: setup?.target ?? "", logs: setup?.logs ?? "" };
  if (!metrics || !watch) return { ...base, running: false, review: false, total: 0, incidents: [], events: [] };
  const latest = typeof metrics.latest_seq === "number" ? metrics.latest_seq : 0;
  const [incidents, events] = await Promise.all([ask(monitor, "/incidents?limit=50"), ask(sensor, `/events?after=${Math.max(0, latest - 30)}&limit=30`)]);
  const rows = (value: unknown) => (Array.isArray(value) ? value.filter(isDict) : []);
  return {
    ...base, running: true, error: "", review: watch.watch_enabled === true, total: typeof metrics.events_total === "number" ? metrics.events_total : 0,
    incidents: rows(incidents?.incidents).map((row): SensorIncident => {
      const evidence = isDict(row.evidence) ? row.evidence : {};
      return {
        id: text(row.id), rule: text(row.rule_id), severity: text(row.severity).toLowerCase(), at: text(row.created_at), analysis: text(row.analysis),
        hits: typeof evidence.hits === "number" ? evidence.hits : 1,
        what: [text(evidence.method), text(evidence.uri) || text(evidence.message_excerpt)].filter(Boolean).join(" ").slice(0, 500),
      };
    }),
    events: rows(events?.events).map((row): SensorEvent => ({
      seq: typeof row.seq === "number" ? row.seq : 0, at: text(row.occurred_at), status: typeof row.status === "number" ? row.status : null,
      what: (row.event_type === "http_access" ? `${text(row.method)} ${text(row.path)}` : text(row.message)).slice(0, 500),
    })).reverse(),
  };
}

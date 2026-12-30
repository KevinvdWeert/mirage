import { createServer, type AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";

export const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;

/** A private folder that is gone after the test. */
export function folder(t: TestContext): string {
  const dir = mkdtempSync(path.join(tmpdir(), "mirage-remote-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function clock(start = Date.parse("2026-12-29T12:00:00Z")) {
  const now = () => now.at;
  now.at = start;
  return now;
}

/** An address where nothing listens. */
export async function closedOrigin(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${port}`;
}

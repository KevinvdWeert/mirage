import type { Item } from "@/lib/workspace-run/types";
import type { Line, Page, Snapshot, Update } from "./types";

/** The conversation on the phone: the latest messages, and older ones that were asked for. */
export type Feed = Snapshot;

function merge(feed: Feed | null, fresh: Line[], order: string[], more: boolean): Page {
  const shown = feed?.items ?? [];
  const known = new Map([...shown, ...fresh].map((line) => [line.id, line]));
  const items = order.flatMap((id) => known.get(id) ?? []);
  const at = shown.findIndex((line) => line.id === order[0]);
  // Nothing joins the two parts: messages in between were missed.
  if (!feed || at < 0) return { items, more };
  return { items: [...shown.slice(0, at), ...items], more: feed.more };
}

export function applyUpdate(feed: Feed | null, update: Update): Feed {
  return {
    runId: null, ...feed, ...merge(feed, update.items, update.order, update.more),
    objectives: update.objectives ?? feed?.objectives ?? [], question: null, canResume: false, failure: null, running: true,
  };
}

export function applySnapshot(feed: Feed | null, snapshot: Snapshot): Feed {
  const page = merge(feed, snapshot.items, snapshot.items.map(({ id }) => id), snapshot.more);
  const older = page.items.slice(0, page.items.length - snapshot.items.length);
  // A snapshot says nothing about older work, so what was running there may have ended.
  if (older.some((line) => "status" in line && line.status === "running")) return snapshot;
  return { ...snapshot, ...page };
}

export function addOlder(feed: Feed, page: Page): Feed {
  const shown = new Set(feed.items.map(({ id }) => id));
  return { ...feed, items: [...page.items.filter(({ id }) => !shown.has(id)), ...feed.items], more: page.more };
}

/** The items the workspace components draw. Output and older steps are loaded on request. */
export const itemsOf = (lines: Line[]): Item[] => lines.map((line) => {
  if (line.kind !== "specialist") return line;
  const { activity, ...specialist } = line;
  return { ...specialist, brief: "", steps: activity ? [activity] : [] };
});

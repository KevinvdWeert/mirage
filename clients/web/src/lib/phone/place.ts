import type { ConversationSummary } from "@/lib/workspace-run/types";

export const TABS = ["home", "chat", "plan", "findings"] as const;
export type Tab = (typeof TABS)[number];
const DETAILS = ["objective", "finding", "specialist", "menu"] as const;
export interface Detail { kind: (typeof DETAILS)[number]; id: string }
/** What is on screen. It lives after the #, so the back button works and it never leaves the phone. */
export interface Place { engagement: string | null; conversation: string | null; tab: Tab; open: Detail | null }

const matching = (value: string | null, pattern: RegExp) => (value && pattern.test(value) ? value : null);

export function parsePlace(hash: string): Place {
  const query = new URLSearchParams(hash.replace(/^#/, ""));
  const open = query.get("open") ?? "";
  const at = open.indexOf(":");
  const kind = DETAILS.find((entry) => entry === open.slice(0, Math.max(at, 0)));
  const conversation = matching(query.get("c"), /^[0-9a-f-]{36}$/);
  return {
    engagement: matching(query.get("e"), /^[\w-]{1,64}$/),
    conversation,
    // A notification names a conversation and no tab.
    tab: TABS.find((entry) => entry === query.get("tab")) ?? (conversation ? "chat" : "home"),
    open: kind ? { kind, id: open.slice(at + 1) } : null,
  };
}

export function formatPlace({ engagement, conversation, tab, open }: Place): string {
  return `#${new URLSearchParams({ ...(engagement && { e: engagement }), ...(conversation && { c: conversation }), tab, ...(open && { open: `${open.kind}:${open.id}` }) })}`;
}

/** The conversation that is running, or the latest one. */
export const firstConversation = (conversations: ConversationSummary[]): string | null =>
  (conversations.find(({ status }) => status === "busy") ?? conversations[0])?.id ?? null;

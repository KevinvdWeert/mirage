"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { notify } from "@/lib/notify";
import type { ConversationUpdate, ConversationView, Item, RunMode, WorkspaceStatus } from "@/lib/workspace-run/types";

const POLL_MS = 5000;
const EMPTY: ConversationView = { items: [], objectives: [], question: null, canResume: false, failure: null, running: false, runId: null, lastRun: null };

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = typeof body === "object" && body !== null && "error" in body && typeof body.error === "string" ? body.error : `Request failed (${response.status}).`;
    throw new Error(message);
  }
  return body as T;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong.");

/** Conversations of one engagement, and the selected one followed live. */
export function useWorkspace(engagementId: string, conversationId: string | null) {
  const base = `/api/engagements/${engagementId}`;
  const [status, setStatus] = useState<WorkspaceStatus | null>(null);
  const [loaded, setLoaded] = useState<{ id: string; view: ConversationView } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const source = useRef<EventSource | null>(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await request<WorkspaceStatus>(`${base}/conversations`));
    } catch (cause) {
      setError(messageOf(cause));
    }
  }, [base]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  const follow = useCallback((id: string) => {
    if (source.current && source.current.readyState !== EventSource.CLOSED) return;
    const events = new EventSource(`${base}/conversations/${id}/stream`);
    source.current = events;
    const items = new Map<string, Item>();
    let watched = false;
    events.addEventListener("update", (event) => {
      watched = true;
      const update = JSON.parse(event.data) as ConversationUpdate;
      for (const item of update.items) items.set(item.id, item);
      const ordered = update.order.flatMap((key) => items.get(key) ?? []);
      setLoaded((current) => {
        const view = current?.id === id ? current.view : EMPTY;
        return { id, view: { ...view, items: ordered, objectives: update.objectives ?? view.objectives, question: null, canResume: false, failure: null, running: true } };
      });
    });
    events.addEventListener("idle", (event) => {
      events.close();
      const view = JSON.parse(event.data) as ConversationView;
      setLoaded({ id, view });
      void refresh();
      if (view.running) follow(id);
      else if (watched) {
        const last = view.items.at(-1);
        if (view.question) notify("The agent has a question", view.question.question);
        else if (view.failure) notify("The run has stopped", view.failure);
        else notify("The run has stopped", last?.kind === "agent" ? last.text : "Open Mirage to continue.");
      }
    });
  }, [base, refresh]);

  useEffect(() => {
    if (!conversationId) return;
    let current = true;
    request<ConversationView>(`${base}/conversations/${conversationId}`).then((view) => {
      if (!current) return;
      setLoaded({ id: conversationId, view });
      setError(null);
      if (view.running) follow(conversationId);
    }, (cause) => { if (current) setError(messageOf(cause)); });
    return () => {
      current = false;
      source.current?.close();
      source.current = null;
    };
  }, [base, conversationId, follow]);

  const view = conversationId && loaded?.id === conversationId ? loaded.view : null;

  // A run started elsewhere, for example in the CLI, shows up here as well.
  const listed = status?.conversations.find((entry) => entry.id === conversationId);
  useEffect(() => {
    if (conversationId && view && listed?.status === "busy") follow(conversationId);
  }, [conversationId, follow, listed, view]);

  const run = useCallback(async (mode: RunMode, action: "message" | "answer" | "resume", value?: string | string[]): Promise<string | null> => {
    setBusy(true);
    setError(null);
    try {
      const started = await request<{ threadId: string; runId: string }>(`${base}/runs`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(conversationId && { threadId: conversationId }), mode, action, value }),
      });
      if (started.threadId === conversationId) {
        setLoaded((current) => current && { ...current, view: { ...current.view, running: true, runId: started.runId, question: null, canResume: false, failure: null } });
        follow(started.threadId);
      }
      void refresh();
      return started.threadId;
    } catch (cause) {
      setError(messageOf(cause));
      return null;
    } finally {
      setBusy(false);
    }
  }, [base, conversationId, follow, refresh]);

  const stop = useCallback(async () => {
    if (!conversationId) return;
    setBusy(true);
    try {
      const { runId } = await request<ConversationView>(`${base}/conversations/${conversationId}`);
      if (runId) {
        await request(`${base}/runs`, {
          method: "DELETE", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ threadId: conversationId, runId }),
        });
      }
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }, [base, conversationId]);

  return { status, view, error, busy, run, stop, clearError: () => setError(null) };
}

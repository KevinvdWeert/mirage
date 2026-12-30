"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { read } from "@/lib/phone/send";
import type { Session } from "@/lib/phone/types";
import { useKeyboard } from "./hooks";
import { Pairing, Waiting } from "./pairing";
import { Remote } from "./remote";
import "../workspace/workspace.css";
import "./phone.css";

const ASK_MS = 2000;

/** The whole app: pair this phone first, then follow and steer the runs. */
export function Phone() {
  const root = useRef<HTMLDivElement>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useKeyboard(root);

  const state = session?.state ?? null;
  const ask = useCallback(async () => {
    try {
      const next = await read<Session>("/m/api/session");
      setProblem(null);
      setSession((last) => {
        if (last?.state === "waiting" && next.state === "none") setNotice("The computer did not allow this phone. Make a new code to try again.");
        return next;
      });
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Something went wrong.");
    }
  }, []);
  useEffect(() => {
    if (state === "paired" || state === "none") return;
    void ask();
    const timer = setInterval(() => void ask(), ASK_MS);
    return () => clearInterval(timer);
  }, [state, ask]);

  useEffect(() => { navigator.serviceWorker?.register("/m/sw.js", { scope: "/m" }).catch(() => { /* The app works without it. */ }); }, []);

  const unpaired = useCallback(() => {
    // Nothing of the last session stays behind, also not in the address.
    history.replaceState(null, "", "/m");
    setNotice("This phone is no longer paired.");
    setSession({ state: "none" });
  }, []);

  return (
    <div ref={root} className="ws m dark">
      <div className="m-status" aria-hidden />
      {session?.state === "paired" ? <Remote phone={session.name} onUnpaired={unpaired} />
        : session?.state === "waiting" ? <Waiting problem={problem} />
          : session ? <Pairing notice={notice} onPaired={(next) => { setNotice(null); setSession(next); }} />
            : <main className="m-start"><p role="status">{problem ? `${problem} Trying again.` : "Connecting to your computer"}</p></main>}
    </div>
  );
}

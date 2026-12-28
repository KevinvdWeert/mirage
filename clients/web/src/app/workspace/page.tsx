"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { WorkspaceStatus } from "@/lib/workspace-run/types";

/** Open the engagement the agent backend is working on, or the newest one. */
export default function WorkspaceHome() {
  const router = useRouter();
  const [message, setMessage] = useState("Opening your workspace");
  const [empty, setEmpty] = useState(false);

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        // Listing also imports engagements that were created in the CLI.
        const response = await fetch("/api/engagements");
        if (!response.ok) throw new Error();
        const engagements = await response.json() as Array<{ id: string; name: string }>;
        if (!current) return;
        if (!engagements.length) { setEmpty(true); setMessage("You have no engagements yet."); return; }
        const status = await fetch(`/api/engagements/${engagements[0].id}/conversations`)
          .then((result) => (result.ok ? result.json() as Promise<WorkspaceStatus> : null)).catch(() => null);
        const active = engagements.find((entry) => entry.name === status?.activeEngagement) ?? engagements[0];
        if (current) router.replace(`/workspace/${active.id}`);
      } catch {
        if (current) setMessage("The engagements could not be loaded. Check that the stack is running, then reload this page.");
      }
    })();
    return () => { current = false; };
  }, [router]);

  return (
    <main className="grid min-h-screen place-content-center justify-items-center gap-4 p-6 text-center">
      <p role="status">{message}</p>
      {empty && <Link className="underline underline-offset-4" href="/engagements/new">Create your first engagement</Link>}
    </main>
  );
}

"use client";

import { useState } from "react";
import { Share, SquarePlus } from "lucide-react";
import { pair, Refused } from "@/lib/phone/send";
import type { Session } from "@/lib/phone/types";

export const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const isInstalled = () => matchMedia("(display-mode: standalone)").matches || ("standalone" in navigator && navigator.standalone === true);
const phoneName = () => (/iPad/.test(navigator.userAgent) ? "iPad" : isApple() ? "iPhone" : /Android/.test(navigator.userAgent) ? "Android phone" : "Phone");

/** Show the code as the computer does, however it is typed. */
function asCode(typed: string): string {
  const code = typed.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  return code.length > 4 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

function Start({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="m-start">
      {/* eslint-disable-next-line @next/next/no-img-element -- the gateway passes on no image service. */}
      <img src="/m/icon-192.png" alt="" width={64} height={64} />
      <h1>{title}</h1>
      {children}
    </main>
  );
}

export function Pairing({ notice, onPaired }: { notice: string | null; onPaired: (session: Session) => void }) {
  // An app on the home screen of an iPhone has its own cookies, so the code belongs there.
  const [inBrowser, setInBrowser] = useState(() => !isApple() || isInstalled());
  const [code, setCode] = useState("");
  const [name, setName] = useState(phoneName);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      onPaired(await pair(code, name.trim()));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Something went wrong.");
      if (cause instanceof Refused && cause.status === 403) setCode("");
      setBusy(false);
    }
  }

  if (!inBrowser) return (
    <Start title="Add Mirage to your home screen">
      {notice && <p className="m-notice" role="status">{notice}</p>}
      <ol className="m-steps">
        <li><Share size={20} aria-hidden /> Tap Share in Safari</li>
        <li><SquarePlus size={20} aria-hidden /> Choose Add to Home Screen</li>
        <li>Open Mirage from the home screen and enter the code there</li>
      </ol>
      <button type="button" className="ws-pill" onClick={() => setInBrowser(true)}>Use it in the browser instead</button>
    </Start>
  );
  return (
    <Start title="Pair this phone">
      {notice && <p className="m-notice" role="status">{notice}</p>}
      <p>On the computer, open the settings of Mirage and choose Pair a phone. Without a desktop, run <code>mirage remote pair</code>.</p>
      <form className="m-form" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <label>Code
          <input className="m-code" value={code} onChange={(event) => setCode(asCode(event.target.value))} placeholder="XXXX-XXXX" inputMode="text"
            autoCapitalize="characters" autoComplete="one-time-code" autoCorrect="off" spellCheck={false} enterKeyHint="go" aria-invalid={error !== null} aria-describedby={error ? "m-pair-error" : undefined} />
        </label>
        <label>Name of this phone
          <input value={name} onChange={(event) => setName(event.target.value)} maxLength={40} autoComplete="off" />
        </label>
        {error && <p id="m-pair-error" className="ws-failure" role="alert">{error}</p>}
        <button type="submit" className="m-big" data-strong disabled={busy || code.length < 9 || !name.trim()}>Pair</button>
      </form>
    </Start>
  );
}

export function Waiting({ problem }: { problem: string | null }) {
  return (
    <Start title="Allow this phone on the computer">
      <p role="status">{problem ? `${problem} Trying again.` : "Mirage on the computer shows the name of this phone. Choose Allow there."}</p>
    </Start>
  );
}

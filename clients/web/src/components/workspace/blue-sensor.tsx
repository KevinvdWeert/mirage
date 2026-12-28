"use client";

import { useState } from "react";
import { ChevronRight, Radar } from "lucide-react";
import type { SensorStatus } from "@/lib/blue-sensor-types";
import { useJson } from "@/lib/use-json";

const REFRESH_MS = 5000;
const time = (value: string) => { const at = new Date(value); return Number.isNaN(at.getTime()) ? "" : at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }); };
const rule = (value: string) => { const text = value.replace(/[_-]+/g, " "); return text.charAt(0).toUpperCase() + text.slice(1); };

export function SensorCard({ onOpen }: { onOpen: () => void }) {
  const { data } = useJson<SensorStatus>("/api/blue", REFRESH_MS);
  const incidents = data?.incidents.length ?? 0;
  return (
    <button type="button" className="ws-card ws-line" onClick={onOpen}>
      <Radar size={16} aria-hidden />
      <span className="ws-line-text"><strong>{!data ? "Loading" : data.running ? `Watching ${data.target.replace(/^https?:\/\//, "") || "your service"}` : data.starting ? "Starting" : "Off"}</strong>
        <span>{data?.running ? `${incidents} incident${incidents === 1 ? "" : "s"}, ${data.total.toLocaleString()} events` : "Watches a service on this computer"}</span></span>
      <ChevronRight size={16} aria-hidden />
    </button>
  );
}

/** Start, stop and read the sensor that watches a service on this computer. */
export function BlueSensor() {
  const { data, error, reload } = useJson<SensorStatus>("/api/blue", REFRESH_MS);
  const [target, setTarget] = useState("");
  const [logs, setLogs] = useState("");
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  async function change(method: "POST" | "DELETE") {
    setBusy(true);
    setRefusal(null);
    try {
      const response = await fetch("/api/blue", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(method === "POST" ? { target, logs, review } : {}) });
      if (!response.ok) setRefusal((await response.json().catch(() => null) as { error?: string } | null)?.error ?? "This did not work.");
    } catch {
      setRefusal("The workspace did not respond.");
    } finally {
      setBusy(false);
      reload();
    }
  }

  if (!data) return <div className="ws-doc"><p className="ws-empty">{error ?? "Loading"}</p></div>;
  const problem = refusal ?? (data.error || null);
  return (
    <div className="ws-doc">
      <span className="ws-eyebrow">Sensor</span>
      <h2>{data.running ? `Watching ${data.target || "your service"}` : data.starting ? "The sensor is starting" : "Watch a service on this computer"}</h2>
      {problem && <p className="ws-failure" role="alert">{problem}</p>}

      {data.running ? (
        <>
          <p className="ws-focus">Use your service through <code>http://127.0.0.1:18080</code>, so that the sensor sees the traffic. {data.logs && <>It also reads the logs in <code>{data.logs}</code>. </>}{data.review ? "Blue reviews new events by itself, which uses your Claude plan." : "Fixed rules look for attacks. Ask Blue in the conversation to investigate them."}</p>
          {data.controllable && <div className="ws-actions"><button type="button" className="ws-pill" disabled={busy} onClick={() => void change("DELETE")}>Stop the sensor</button></div>}
          <section className="ws-section"><h3>Incidents</h3>
            {data.incidents.length === 0 ? <p className="ws-empty">Nothing suspicious so far.</p> : (
              <table className="ws-table"><tbody>{data.incidents.map((incident) => (
                <tr key={incident.id}><td><span className="ws-severity" data-severity={incident.severity} aria-hidden /> {rule(incident.rule)}<small>{incident.what}</small>{incident.analysis && <small>{incident.analysis}</small>}</td>
                  <td>{rule(incident.severity)}</td><td data-number>{incident.hits > 1 ? `${incident.hits} times` : ""}<small>{time(incident.at)}</small></td></tr>
              ))}</tbody></table>
            )}
          </section>
          <section className="ws-section"><h3>Latest events</h3>
            {data.events.length === 0 ? <p className="ws-empty">No events yet. Open your service through the address above.</p> : (
              <div className="ws-log">{data.events.map((event) => <div key={event.seq}><time>{time(event.at)}</time><code>{event.what}</code><span>{event.status ?? ""}</span></div>)}</div>
            )}
          </section>
        </>
      ) : data.starting ? (
        <p className="ws-focus">The first time, Docker downloads and builds the sensor. That can take several minutes. You can close this panel; it goes on.</p>
      ) : data.controllable ? (
        <>
          <p className="ws-focus">The sensor sits between you and a web service that runs on this computer, and records requests that look like an attack. It cannot see a server on the internet; for those, let Blue work from the findings of Red.</p>
          <form className="ws-fields" onSubmit={(event) => { event.preventDefault(); void change("POST"); }}>
            <label>Service<input value={target} onChange={(event) => setTarget(event.target.value)} placeholder="127.0.0.1:3000" required autoComplete="off" spellCheck={false} /></label>
            <label>Log folder, if you have one<input value={logs} onChange={(event) => setLogs(event.target.value)} placeholder="/var/log/apache2" autoComplete="off" spellCheck={false} /><small>The sensor can read the files in this folder, not change them.</small></label>
            <label data-check><input type="checkbox" checked={review} onChange={(event) => setReview(event.target.checked)} />Let Blue review new events by itself<small>This uses your Claude plan for as long as there is traffic.</small></label>
            <button type="submit" className="ws-pill" data-strong disabled={busy || !target.trim()}>Start the sensor</button>
          </form>
          <p className="ws-note">The first start downloads images from Docker Hub, so it needs internet and some disk space.</p>
        </>
      ) : <p className="ws-empty">The sensor is off. Start it from the desktop app, or with /blue up in the terminal.</p>}
    </div>
  );
}

"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ChevronRight, Download, MessageSquare } from "lucide-react";
import { ReportButton } from "@/components/report-button";
import { PlanGraph } from "@/components/workspace/plan";
import type { EngagementSummary } from "@/lib/engagement-overview";
import { DECLINED_REASON, isDeclined, planFocus } from "@/lib/objectives";
import { readRules, windowState } from "@/lib/rules-of-engagement";
import { shortCount } from "@/lib/usage";
import { useJson } from "@/lib/use-json";

const day = (value: Date) => value.toLocaleDateString([], { day: "numeric", month: "long", timeZone: "UTC" });
const sentence = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

function outcome({ objectives, findings }: EngagementSummary): string {
  if (!objectives.length) return "Nothing has been tested yet. Open the workspace to make a plan and start.";
  const done = objectives.filter((objective) => objective.status === "completed").length;
  const found = findings.length ? `${findings.length} finding${findings.length === 1 ? "" : "s"}` : "no findings";
  const focus = planFocus(objectives);
  const next = focus?.state === "now" ? ` Working on: ${focus.objectives[0].title}` : focus?.state === "next" ? ` Up next: ${focus.objectives[0].title}` : "";
  return `${done} of ${objectives.length} objectives completed, with ${found}.${next}`;
}

/** One target: what may be tested, how far it is and what came out. */
export default function EngagementOverviewPage() {
  const id = String(useParams().id);
  const router = useRouter();
  const { data, error } = useJson<EngagementSummary>(`/api/engagements/${id}/summary`, 15_000);
  if (!data) return <p className="ws-empty">{error ?? "Loading"}</p>;

  const { objectives, findings, usage } = data;
  const rules = readRules(data.roe);
  const state = windowState(rules.windows, Date.now());
  const declined = objectives.filter(isDeclined);
  return (
    <div className="ws-view">
      <div className="ws-head">
        <div className="ws-lead"><h1>{data.name}</h1><p>{outcome(data)}</p></div>
        <div className="ws-actions">
          <Link className="ws-pill" data-strong href={`/workspace/${id}`}><MessageSquare size={14} aria-hidden /> Open workspace</Link>
          {objectives.length > 0 && <><ReportButton engagementId={id} className="ws-pill" />
            <a className="ws-pill" href={`/api/engagements/${id}/export?format=markdown`} download><Download size={14} aria-hidden /> Markdown</a>
            <a className="ws-pill" href={`/api/engagements/${id}/export?format=json`} download><Download size={14} aria-hidden /> JSON</a></>}
        </div>
      </div>

      {objectives.length > 0 && <section aria-label="Plan"><PlanGraph objectives={objectives} findings={findings} onSelect={(objective) => router.push(`/workspace/${id}?open=objective:${encodeURIComponent(objective)}`)} /></section>}

      <div className="ws-split">
        <div className="ws-stack">
          <h2>What was found</h2>
          {findings.length === 0 && <p className="ws-empty">No findings yet.</p>}
          {findings.map((finding) => (
            <Link key={finding.id} className="ws-card ws-line" href={`/workspace/${id}?open=finding:${encodeURIComponent(finding.id)}`}>
              <span className="ws-severity" data-severity={finding.severity.toLowerCase()} aria-hidden />
              <span className="ws-line-text"><strong>{finding.title}</strong><span>{[sentence(finding.severity), finding.status, finding.asset].filter(Boolean).join(" · ")}</span></span>
              <ChevronRight size={16} aria-hidden />
            </Link>
          ))}
          {data.notes.map((note) => <p key={note} className="ws-note">{note}</p>)}
          {declined.length > 0 && (
            <section className="ws-declined" aria-labelledby="declined">
              <h3 id="declined">{declined.length} not tested</h3>
              <p>{DECLINED_REASON}</p>
              <ul>{declined.map((objective) => <li key={objective.id}>{objective.title}</li>)}</ul>
            </section>
          )}
        </div>

        <aside className="ws-stack ws-side" aria-label="Rules and effort">
          <div>
            <h2>Test window</h2>
            {state ? <><strong className={state.open ? "ws-open" : "ws-shut"}>{state.text}</strong>{rules.windows.map((entry) => <p key={entry.from.getTime()}>{day(entry.from)} to {day(entry.to)}</p>)}</> : <p>No dates were set.</p>}
          </div>
          <div>
            <h2>In scope<small>{rules.inScope.length}</small></h2>
            {rules.inScope.length ? <ul className="ws-hosts">{rules.inScope.map((entry) => <li key={entry.target}><code>{entry.target}</code></li>)}</ul> : <p>No scope yet. Red cannot start without it.</p>}
          </div>
          {rules.outOfScope.length > 0 && <div><h2>Off limits</h2><ul className="ws-hosts">{rules.outOfScope.map((entry) => <li key={entry.target} data-out><code>{entry.target}</code></li>)}</ul></div>}
          <div>
            <h2>Effort</h2>
            {data.worked && <p>{data.worked} of work</p>}
            <p>{usage.answers ? <>{shortCount(usage.written)} tokens written in {usage.answers.toLocaleString()} answers. <Link className="ws-link" href="/usage">See usage</Link></> : "No model use yet."}</p>
            {data.lastActivity && <p>Last active {new Date(data.lastActivity).toLocaleString([], { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}</p>}
          </div>
        </aside>
      </div>
    </div>
  );
}

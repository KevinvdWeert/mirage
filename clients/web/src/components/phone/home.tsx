"use client";

import { ChevronRight } from "lucide-react";
import { planFocus, planStatus } from "@/lib/objectives";
import { countPlan, countSeverities } from "@/lib/phone/home";
import type { EngagementRow } from "@/lib/phone/types";
import type { Usage } from "@/lib/usage";
import type { Objective } from "@/lib/workspace-run/types";
import { Empty, FindingCard, type Finding } from "../workspace/panels";
import { clockTime, useRead } from "./hooks";

const USAGE_MS = 60_000;
const FOCUS = { now: "Now", next: "Next", waiting: "Waiting" };
const day = (at: string | number) => new Date(at).toLocaleDateString([], { month: "short", day: "numeric" });
const today = (at: number) => new Date(at).toDateString() === new Date().toDateString();

/** What is left of the limits of the model plan. */
export function Limits({ usage, failed }: { usage: Usage | null; failed: boolean }) {
  if (!usage) return <p className="ws-empty">{failed ? "The usage could not be loaded." : "Loading"}</p>;
  if (!usage.limits) return <p className="ws-empty">The limits of the plan are not known yet.</p>;
  return usage.limits.windows.map((window) => (
    <div key={window.key} className="m-limit">
      <div><span>{window.name}</span><span>{Math.round(window.used * 100)}% used{window.resetsAt !== null && `, resets ${today(window.resetsAt) ? clockTime(window.resetsAt) : day(window.resetsAt)}`}</span></div>
      <div className="ws-meter" data-level={window.used >= 1 ? "full" : window.used >= 0.8 ? "high" : undefined}><span style={{ width: `${Math.min(100, window.used * 100)}%` }} /></div>
    </div>
  ));
}

/** The switch that lets a run do everything. Agents that never ask get a line instead, because there is nothing to switch. */
export function AllowRun({ asks, running, on, busy, onChange }: { asks: boolean | null; running: boolean; on: boolean; busy: boolean; onChange: (allow: boolean) => void }) {
  if (asks === null) return null;
  if (!asks) return (
    <div className="ws-card m-allowed-line">
      <span className="ws-line-text"><strong>Everything is allowed</strong>
        <span>The agents don’t ask for approval. The scope still counts. To approve risky actions yourself, turn on “Ask me before risky actions” in the settings on the computer.</span></span>
    </div>
  );
  return (
    <button type="button" role="switch" aria-checked={on} className="ws-card m-switch" disabled={busy || !running} onClick={() => onChange(!on)}>
      <span className="ws-line-text"><strong>Allow everything in this run</strong>
        <span>{on ? "The agent no longer asks. This ends with the run." : running ? "The agent asks before a risky action." : "You can use this while the agent works."}</span></span>
      <i aria-hidden />
    </button>
  );
}

/** Everything at a glance. */
export function Home({ engagement, engagements, active, asks, running, allowed, busy, objectives, planKnown, findings, findingsState, onAllow, onUnpaired, onFinding, onObjective, onFindings, onPlan, onEngagement }: {
  engagement: string; engagements: EngagementRow[]; active: string | null; asks: boolean | null; running: boolean; allowed: boolean; busy: boolean;
  objectives: Objective[]; planKnown: boolean; findings: Finding[]; findingsState: "loading" | "failed" | "known";
  onAllow: (allow: boolean) => void; onUnpaired: () => void; onFinding: (id: string) => void; onObjective: (id: string) => void; onFindings: () => void; onPlan: () => void; onEngagement: (id: string) => void;
}) {
  const { data: usage, failed } = useRead<Usage>("/m/api/usage", onUnpaired, USAGE_MS);
  const plan = countPlan(objectives);
  const focus = planFocus(objectives);
  const others = engagements.filter(({ id }) => id !== engagement);
  return (
    <div className="ws-doc m-home">
      <AllowRun asks={asks} running={running} on={allowed} busy={busy} onChange={onAllow} />

      <section aria-labelledby="m-home-findings">
        <h2 id="m-home-findings">Findings</h2>
        {findingsState !== "known" ? <Empty>{findingsState === "failed" ? "The findings could not be loaded. Trying again." : "Loading"}</Empty> : <>
          <dl className="m-counts">{countSeverities(findings).map(({ severity, name, count }) => (
            <div key={severity}><dt><span className="ws-severity" data-severity={severity} aria-hidden />{name}</dt><dd data-none={count === 0 || undefined}>{count}</dd></div>
          ))}</dl>
          {findings.length > 0 && <div className="ws-list">{findings.slice(0, 3).map((finding) => <FindingCard key={finding.id} finding={finding} onOpen={onFinding} />)}</div>}
          {findings.length > 3 && <button type="button" className="ws-pill" onClick={onFindings}>All {findings.length} findings</button>}
        </>}
      </section>

      <section aria-labelledby="m-home-plan">
        <h2 id="m-home-plan">Plan</h2>
        {!plan.total ? <Empty>{planKnown ? "There is no plan yet." : "Loading"}</Empty> : <>
          <button type="button" className="m-progress" onClick={onPlan}>
            <span><strong>{plan.done} of {plan.total} done</strong>{plan.words && <span>{plan.words}</span>}</span>
            <span className="m-steps-bar" aria-hidden>{objectives.map((objective) => [objective.id, planStatus(objective)] as const).filter(([, status]) => status !== "cancelled").map(([id, status]) => <i key={id} data-status={status} />)}</span>
          </button>
          {focus && <button type="button" className="ws-card ws-line" onClick={() => onObjective(focus.objectives[0]!.id)}>
            <span className="ws-line-text"><strong>{focus.objectives[0]!.title}</strong><span>{FOCUS[focus.state]}{focus.objectives.length > 1 && `, with ${focus.objectives.length - 1} more`}</span></span>
            <ChevronRight size={16} aria-hidden />
          </button>}
        </>}
      </section>

      <section aria-labelledby="m-home-usage">
        <h2 id="m-home-usage">Usage limits</h2>
        <Limits usage={usage} failed={failed} />
      </section>

      {others.length > 0 && <section aria-labelledby="m-home-others">
        <h2 id="m-home-others">Other engagements</h2>
        <div className="ws-list">{others.map((entry) => (
          <button key={entry.id} type="button" className="ws-card ws-line" onClick={() => onEngagement(entry.id)}>
            <span className="ws-line-text"><strong>{entry.name}</strong><span>{[entry.name === active && "Active", entry.target].filter(Boolean).join(" · ")}</span></span>
            <ChevronRight size={16} aria-hidden />
          </button>
        ))}</div>
      </section>}
    </div>
  );
}

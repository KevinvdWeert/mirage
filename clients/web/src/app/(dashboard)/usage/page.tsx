"use client";

import Link from "next/link";
import { agentName } from "@/lib/workspace-run/timeline";
import { modelName, shortCount, sumTokens, type LimitWindow, type Tokens, type Usage, type UsageDay } from "@/lib/usage";
import { useJson } from "@/lib/use-json";

const moment = (at: number) => new Date(at).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });
const dateOf = (day: string) => new Date(`${day}T12:00:00`);

function Limit({ limit, now }: { limit: LimitWindow; now: number }) {
  // After the reset the saved value says nothing about the new period.
  const over = limit.resetsAt !== null && limit.resetsAt <= now;
  const percent = over ? 0 : Math.floor(limit.used * 100);
  const level = percent >= 95 ? "full" : percent >= 80 ? "high" : undefined;
  return (
    <div className="ws-limit">
      <div><span>{limit.name}</span><strong>{over ? "New period" : `${percent}%`}</strong></div>
      <div className="ws-meter" data-level={level} role="meter" aria-label={limit.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, percent)}><span style={{ width: `${Math.min(100, percent)}%` }} /></div>
      <p className="ws-note">{over ? "Shown again after the next answer" : [level === "full" ? "Almost nothing left" : level === "high" ? "Little left" : "", limit.resetsAt ? `Starts again ${moment(limit.resetsAt)}` : ""].filter(Boolean).join(". ")}</p>
    </div>
  );
}

function Bars({ days }: { days: UsageDay[] }) {
  const most = Math.max(1, ...days.map((day) => day.written));
  const peak = days.findIndex((day) => day.written === most);
  return (
    <>
      <div className="ws-bars" role="list" aria-label="Tokens written per day">
        {days.map((day, index) => (
          <div key={day.day} className="ws-bar" role="listitem" tabIndex={0} aria-label={`${dateOf(day.day).toLocaleDateString([], { day: "numeric", month: "long" })}: ${day.written.toLocaleString()} tokens written, ${day.answers} answers`}>
            {day.written > 0 && (index === peak || index === days.length - 1) && <b>{shortCount(day.written)}</b>}
            {day.written > 0 && <i style={{ height: `max(3px, ${(day.written / most) * 82}%)` }} />}
            <span className="ws-tip" aria-hidden><strong>{dateOf(day.day).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}</strong><span>{shortCount(day.written)} written</span><span>{shortCount(day.read)} read</span><span>{day.answers} answers</span></span>
          </div>
        ))}
      </div>
      <div className="ws-days" aria-hidden>{days.map((day, index) => <span key={day.day}>{(days.length - 1 - index) % 3 === 0 ? dateOf(day.day).toLocaleDateString([], { day: "numeric", month: "short" }) : ""}</span>)}</div>
    </>
  );
}

function TokenTable({ first, rows }: { first: string; rows: Array<Tokens & { key: string; name: React.ReactNode }> }) {
  return (
    <table className="ws-table">
      <thead><tr><th scope="col">{first}</th><th scope="col" data-number>Answers</th><th scope="col" data-number>Written</th><th scope="col" data-number>Read</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.key}><td>{row.name}</td><td data-number>{row.answers.toLocaleString()}</td><td data-number title={row.written.toLocaleString()}>{shortCount(row.written)}</td><td data-number title={row.read.toLocaleString()}>{shortCount(row.read)}</td></tr>)}</tbody>
    </table>
  );
}

export default function UsagePage() {
  const { data, error } = useJson<Usage>("/api/usage", 30_000);
  if (!data) return <p className="ws-empty">{error ?? "Loading"}</p>;
  const { limits, gateway, engagements } = data;
  const today = gateway?.days.at(-1), week = gateway && sumTokens(gateway.days.slice(-7));
  return (
    <div className="ws-view">
      <div className="ws-lead">
        <h1>Usage</h1>
        <p>How much of your Claude plan is left, and which work used it. Written tokens are the answers of the model. Read tokens are what it had to go through first, and mostly come from the cache.</p>
      </div>

      <section className="ws-stack" aria-labelledby="usage-limits">
        <h2 id="usage-limits">Claude plan{limits && <small>as of {moment(limits.at)}</small>}</h2>
        {limits ? <div className="ws-limits">{limits.windows.map((limit) => <Limit key={limit.key} limit={limit} now={Date.now()} />)}</div>
          : <p className="ws-empty">Claude reports this with every answer, so it appears after the next one. It needs a connected Claude subscription.</p>}
      </section>

      {gateway && today && week ? (
        <>
          <section className="ws-stack" aria-labelledby="usage-days">
            <h2 id="usage-days">Written per day<small>today {shortCount(today.written)}, last 7 days {shortCount(week.written)}</small></h2>
            <Bars days={gateway.days} />
          </section>
          {gateway.models.length > 0 && <section className="ws-stack" aria-labelledby="usage-models">
            <h2 id="usage-models">By model<small>last {gateway.days.length} days</small></h2>
            <TokenTable first="Model" rows={gateway.models.map((row) => ({ ...row, key: row.model, name: modelName(row.model) }))} />
          </section>}
        </>
      ) : <p className="ws-empty">The daily totals come from the agent backend, which does not answer. Turn it on in the settings.</p>}

      {engagements.length > 0 && (
        <section className="ws-stack" aria-labelledby="usage-engagements">
          <h2 id="usage-engagements">By engagement<small>since the start, without Blue</small></h2>
          <TokenTable first="Engagement" rows={engagements.map((row) => ({
            ...row, key: row.id,
            name: <><Link href={`/engagements/${row.id}`}>{row.name}</Link><small>{row.agents.map((agent) => `${agentName(agent.agent)} ${shortCount(agent.written)}`).join(", ")}</small></>,
          }))} />
        </section>
      )}
    </div>
  );
}

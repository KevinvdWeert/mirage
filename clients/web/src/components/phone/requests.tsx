"use client";

import { useState } from "react";
import { Check, ShieldAlert } from "lucide-react";
import { agentName } from "@/lib/workspace-run/timeline";
import type { Question } from "@/lib/workspace-run/types";
import type { Approval } from "@/lib/phone/types";
import { clockTime, useSettled } from "./hooks";

function Panel({ eyebrow, title, onLater, children, actions }: { eyebrow: string; title: string; onLater: () => void; children?: React.ReactNode; actions: React.ReactNode }) {
  return (
    <section className="m-request" aria-labelledby="m-request-title">
      <div className="m-request-head"><span className="ws-eyebrow">{eyebrow}</span><button type="button" className="ws-pill" onClick={onLater}>Look at the conversation</button></div>
      <div className="m-request-body">
        <h2 id="m-request-title" role="alert">{title}</h2>
        {children}
      </div>
      <div className="m-request-actions">{actions}</div>
    </section>
  );
}

/** Give it a `key`: what was picked belongs to one question. */
export function QuestionPanel({ question, busy, onAnswer, onLater }: { question: Question; busy: boolean; onAnswer: (answer: string | string[]) => void; onLater: () => void }) {
  const settled = useSettled();
  const [picked, setPicked] = useState<string[]>([]);
  const [own, setOwn] = useState("");
  const { multiSelect, options } = question;
  const freeText = question.allowOther || options.length === 0;
  const extra = own.trim();
  const answers = extra ? [...(multiSelect ? picked : []), extra] : picked;

  function pick(label: string) {
    if (!multiSelect) { setPicked([label]); setOwn(""); return; }
    setPicked(picked.includes(label) ? picked.filter((entry) => entry !== label) : [...picked, label]);
  }
  return (
    <Panel eyebrow={question.header || "Question"} title={question.question} onLater={onLater} actions={
      <button type="button" className="m-big" data-strong disabled={!settled || busy || !answers.length} onClick={() => onAnswer(multiSelect ? answers : answers[0]!)}>Send answer</button>
    }>
      {options.length > 0 && <div className="ws-options" role="group" aria-labelledby="m-request-title">
        {options.map(({ label, description }) => {
          const chosen = picked.includes(label) && (multiSelect || !extra);
          return (
            <button key={label} type="button" className="ws-option" aria-pressed={chosen} disabled={!settled || busy} onClick={() => pick(label)}>
              <strong>{label}</strong>{description && <span>{description}</span>}{chosen && <Check size={18} aria-hidden />}
            </button>
          );
        })}
      </div>}
      {freeText && <input className="m-own" value={own} onChange={(event) => setOwn(event.target.value)} aria-label="Your own answer" placeholder="Your own answer" enterKeyHint="done" disabled={busy} />}
    </Panel>
  );
}

export function ApprovalPanel({ approval, waiting, busy, onDecide, onAllowRun, onLater }: { approval: Approval; waiting: number; busy: boolean; onDecide: (decision: "allow" | "deny") => void; /** Missing when the switch cannot cover this request. */ onAllowRun?: () => void; onLater: () => void }) {
  const settled = useSettled();
  const disabled = !settled || busy;
  return (
    <Panel eyebrow={waiting > 1 ? `Approval needed, 1 of ${waiting}` : "Approval needed"} title={approval.reason || "The agent wants to do this"} onLater={onLater} actions={<>
      <button type="button" className="m-big" data-deny disabled={disabled} onClick={() => onDecide("deny")}>Deny</button>
      <button type="button" className="m-big" data-allow disabled={disabled} onClick={() => onDecide("allow")}>Allow</button>
      {onAllowRun && <button type="button" className="m-all" disabled={disabled} onClick={onAllowRun}>Allow everything in this run</button>}
    </>}>
      <p className="m-tool"><ShieldAlert size={18} aria-hidden /><code>{approval.tool}</code></p>
      <p className="ws-empty">Asked by {agentName(approval.agent)}. You can answer until {clockTime(approval.expiresAt)}.</p>
      {approval.args.length > 0 ? <dl className="m-args">{approval.args.map(({ name, value }) => <div key={name}><dt>{name}</dt><dd>{value || "(empty)"}</dd></div>)}</dl>
        : <p className="ws-empty">This action has no arguments.</p>}
    </Panel>
  );
}

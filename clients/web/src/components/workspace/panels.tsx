"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronRight, Download, FileText } from "lucide-react";
import { agentName, duration, type TerminalEntry } from "@/lib/workspace-run/timeline";
import { findingsOf, isFoundBy } from "@/lib/finding-links";
import { DECLINED_REASON, isDeclined } from "@/lib/objectives";
import type { Objective, SpecialistItem } from "@/lib/workspace-run/types";
import { ReportButton } from "@/components/report-button";
import { AgentAvatar } from "./agent-avatar";
import { Prose, SpecialistCard, ToolRow, type LoadStep } from "./chat-lane";
import { ObjectiveNav, ObjectiveState } from "./plan";

export interface Finding {
  id: string; title: string; severity: string; description: string; evidence: string; attackVector: string;
  affectedAssets: string[]; cvssScore?: number; cvssVector?: string; cwe?: string[]; mitre?: string[]; remediation?: string;
  verificationStatus?: string; discoveredAt?: string;
}
export interface WorkspaceFile { name: string; folder: string; path: string; size: number }

const words = (value: string) => value.replaceAll("_", " ").replaceAll("-", " ");
const sentence = (value: string) => { const text = words(value); return text.charAt(0).toUpperCase() + text.slice(1); };

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="ws-empty">{children}</p>;
}

export function Terminal({ entries, limit }: { entries: TerminalEntry[]; limit: number }) {
  const view = useRef<HTMLDivElement>(null);
  const shown = entries.slice(-limit);
  const last = shown.at(-1);
  useEffect(() => { if (view.current) view.current.scrollTop = view.current.scrollHeight; }, [last?.id, last?.output]);
  return (
    <div ref={view} className="ws-terminal" tabIndex={0} role="log" aria-label="Commands run by the agent">
      {shown.length === 0 && <span className="ws-terminal-empty">No commands yet</span>}
      {entries.length > shown.length && limit > 10 && <div className="ws-terminal-empty">{entries.length - shown.length} earlier commands are in the conversation</div>}
      {shown.map((entry) => (
        <div key={entry.id}>
          <div><span className="ws-prompt">{entry.agent === "mirage" ? "mirage" : entry.agent}@sandbox$</span> {entry.command}</div>
          {entry.output && <div className="ws-output" data-status={entry.status}>{entry.output}</div>}
          {entry.status === "running" && <span className="ws-caret" aria-label="Running" />}
        </div>
      ))}
    </div>
  );
}

function Section({ number, title, children }: { number: number; title: string; children: React.ReactNode }) {
  return (
    <section className="ws-section">
      <h3><span className="ws-number">{String(number).padStart(2, "0")}</span>{title}</h3>
      <div>{children}</div>
    </section>
  );
}

function Sections({ parts }: { parts: Array<[string, React.ReactNode]> }) {
  return parts.filter(([, body]) => body).map(([title, body], index) => <Section key={title} number={index + 1} title={title}>{body}</Section>);
}

function Facts({ facts }: { facts: Array<[string, string]> }) {
  return <dl className="ws-facts">{facts.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

function ObjectiveLinks({ objectives, onSelect }: { objectives: Objective[]; onSelect: (id: string) => void }) {
  return <ul>{objectives.map((entry) => <li key={entry.id}><button type="button" className="ws-link" onClick={() => onSelect(entry.id)}>{entry.title}</button> <ObjectiveState objective={entry} /></li>)}</ul>;
}

export function ObjectiveView({ objective, objectives, findings, worked, onSelect, onFinding, onPlan }: {
  objective: Objective; objectives: Objective[]; findings: Finding[]; worked?: number;
  onSelect: (id: string) => void; onFinding: (id: string) => void; onPlan: () => void;
}) {
  const found = findingsOf(objective, findings);
  const waiting = objectives.filter((entry) => objective.blocked_by.includes(entry.id));
  const following = objectives.filter((entry) => entry.blocked_by.includes(objective.id));
  return (
    <article className="ws-doc">
      <ObjectiveNav objective={objective} objectives={objectives} onSelect={onSelect} onPlan={onPlan} />
      <span className="ws-eyebrow">Operation objective</span>
      <h2>{objective.title}</h2>
      <div className="ws-meta">
        <ObjectiveState objective={objective} />
        <Facts facts={[["Phase", sentence(objective.phase)], ["Priority", objective.priority === null ? "" : `P${objective.priority}`], ["OPSEC", sentence(objective.opsec)], ["Owner", objective.owner && agentName(objective.owner)], ["Time", duration(0, worked)]]} />
      </div>
      <Sections parts={[
        ["Objective", objective.description && <Prose>{objective.description}</Prose>],
        ["ATT&CK techniques", objective.mitre.length > 0 && <code>{objective.mitre.join(" · ")}</code>],
        ["Acceptance criteria", objective.acceptance_criteria.length > 0 && <ol>{objective.acceptance_criteria.map((entry) => <li key={entry}>{entry}</li>)}</ol>],
        ["Findings", found.length > 0 && <div className="ws-list">{found.map((finding) => <FindingCard key={finding.id} finding={finding} onOpen={onFinding} />)}</div>],
        ["Waits for", waiting.length > 0 && <ObjectiveLinks objectives={waiting} onSelect={onSelect} />],
        ["Needed for", following.length > 0 && <ObjectiveLinks objectives={following} onSelect={onSelect} />],
        ["OPSEC considerations", (objective.opsec_notes || objective.c2_tier) && <><Facts facts={[["C2 tier", sentence(objective.c2_tier)]]} />{objective.opsec_notes && <Prose>{objective.opsec_notes}</Prose>}</>],
        ["Outcome", objective.outcome && <Prose>{isDeclined(objective) ? DECLINED_REASON : objective.outcome}</Prose>],
        ["Notes", objective.notes && <Prose>{objective.notes}</Prose>],
      ]} />
    </article>
  );
}

export function Specialists({ items, onOpen }: { items: SpecialistItem[]; onOpen: (id: string) => void }) {
  return (
    <div className="ws-doc">
      <span className="ws-eyebrow">Specialists</span>
      <h2>{items.length} dispatched</h2>
      <div className="ws-list">{items.map((item) => <SpecialistCard key={item.id} item={item} onOpen={onOpen} />)}</div>
    </div>
  );
}

export function SpecialistView({ item, load }: { item: SpecialistItem; load?: LoadStep }) {
  const [brief, setBrief] = useState(false);
  return (
    <article className="ws-doc">
      <div className="ws-specialist-head"><AgentAvatar agent={item.agent} size={44} active={item.status === "running"} /><span className="ws-eyebrow">{agentName(item.agent)}</span></div>
      <h2>{item.title || agentName(item.agent)}</h2>
      <div className="ws-meta">
        <span className="ws-state" data-status={item.status}>{sentence(item.status)}</span>
        <Facts facts={[["Took", duration(item.at, item.endedAt)], ["Steps", String(item.steps.length)]]} />
      </div>
      {item.status === "failed" && item.note && <p className="ws-failure">{item.note}</p>}
      {item.brief && <><button type="button" className="ws-group" aria-expanded={brief} onClick={() => setBrief(!brief)}><span>Instructions from the coordinator</span><ChevronRight size={14} aria-hidden className="ws-turn" /></button>{brief && <div className="ws-nested"><Prose>{item.brief}</Prose></div>}</>}
      <div className="ws-steps">
        {item.steps.length === 0 && <Empty>No steps recorded</Empty>}
        {item.steps.map((step) => step.kind === "tool" ? <ToolRow key={step.id} step={step} load={load} /> : <Prose key={step.id}>{step.text}</Prose>)}
      </div>
    </article>
  );
}

export function FindingCard({ finding, onOpen }: { finding: Finding; onOpen: (id: string) => void }) {
  return (
    <button type="button" className="ws-card ws-line" onClick={() => onOpen(finding.id)}>
      <span className="ws-line-text"><strong>{finding.title}</strong><span>{sentence(finding.severity)}{finding.verificationStatus && ` · ${words(finding.verificationStatus)}`}</span></span>
      <span className="ws-severity" data-severity={finding.severity} aria-hidden />
      <ChevronRight size={16} aria-hidden />
    </button>
  );
}

export function FileCard({ file, onOpen }: { file: WorkspaceFile; onOpen: (path: string) => void }) {
  return (
    <button type="button" className="ws-card ws-line" onClick={() => onOpen(file.path)}>
      <FileText size={16} aria-hidden />
      <span className="ws-line-text"><strong>{sentence(file.name.replace(/\.md$/, ""))}</strong><span>{file.path}</span></span>
      <ChevronRight size={16} aria-hidden />
    </button>
  );
}

export function Findings({ engagementId, findings, reports, onFinding, onFile }: {
  engagementId: string; findings: Finding[]; reports: WorkspaceFile[]; onFinding: (id: string) => void; onFile: (path: string) => void;
}) {
  return (
    <div className="ws-doc">
      <span className="ws-eyebrow">Findings and reports</span>
      <h2>{findings.length} finding{findings.length === 1 ? "" : "s"}, {reports.length} document{reports.length === 1 ? "" : "s"}</h2>
      {!findings.length && !reports.length && <Empty>The agent has not written any findings or reports yet.</Empty>}
      <div className="ws-list">
        {findings.map((finding) => <FindingCard key={finding.id} finding={finding} onOpen={onFinding} />)}
        {reports.map((file) => <FileCard key={file.path} file={file} onOpen={onFile} />)}
      </div>
      <div className="ws-exports">
        <ReportButton engagementId={engagementId} className="ws-pill" />
        <a className="ws-pill" href={`/api/engagements/${encodeURIComponent(engagementId)}/export?format=markdown`} download><Download size={14} aria-hidden /> Export as Markdown</a>
      </div>
    </div>
  );
}

export function FindingView({ finding, objectives, onObjective }: { finding: Finding; objectives: Objective[]; onObjective: (id: string) => void }) {
  const from = objectives.filter((objective) => isFoundBy(objective, finding.id));
  return (
    <article className="ws-doc">
      <span className="ws-eyebrow">{finding.id}</span>
      <h2>{finding.title}</h2>
      <div className="ws-meta">
        <span className="ws-state"><span className="ws-severity" data-severity={finding.severity} aria-hidden /> {sentence(finding.severity)}</span>
        <Facts facts={[["CVSS", finding.cvssScore === undefined ? "" : String(finding.cvssScore)], ["Status", words(finding.verificationStatus ?? "")], ["CWE", finding.cwe?.join(", ") ?? ""]]} />
      </div>
      <Sections parts={[
        ["Summary", <Prose key="summary">{finding.description}</Prose>],
        ["Attack vector", <Prose key="vector">{finding.attackVector}</Prose>],
        ["Affected", finding.affectedAssets.length > 0 && <ul>{finding.affectedAssets.map((asset) => <li key={asset}><code>{asset}</code></li>)}</ul>],
        ["Evidence", <Prose key="evidence">{finding.evidence}</Prose>],
        ["Remediation", finding.remediation && <Prose>{finding.remediation}</Prose>],
        ["Found by", from.length > 0 && <ObjectiveLinks objectives={from} onSelect={onObjective} />],
      ]} />
    </article>
  );
}

export function Files({ files, onOpen }: { files: WorkspaceFile[]; onOpen: (path: string) => void }) {
  const folders = [...new Set(files.map((file) => file.folder))];
  return (
    <div className="ws-doc">
      <span className="ws-eyebrow">Files</span>
      <h2>{files.length} file{files.length === 1 ? "" : "s"} in this engagement</h2>
      {folders.map((folder) => {
        const inside = files.filter((file) => file.folder === folder);
        return (
          <details key={folder} open={inside.length <= 20} className="ws-folder">
            <summary>{folder} <span>{inside.length}</span></summary>
            {inside.map((file) => (
              <button key={file.path} type="button" onClick={() => onOpen(file.path)}><code>{file.name}</code><span>{file.size < 1024 ? `${file.size} B` : `${(file.size / 1024).toFixed(1)} KB`}</span></button>
            ))}
          </details>
        );
      })}
    </div>
  );
}

const PREVIEW_LIMIT = 200_000;

export function FileView({ engagement, path }: { engagement: string; path: string }) {
  const url = `/api/workspace/${encodeURIComponent(engagement)}/files/${path.split("/").map(encodeURIComponent).join("/")}`;
  const [content, setContent] = useState<{ url: string; text: string | null } | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    fetch(url, { signal: abort.signal }).then(async (response) => setContent({ url, text: response.ok ? await response.text() : null }))
      .catch(() => { if (!abort.signal.aborted) setContent({ url, text: null }); });
    return () => abort.abort();
  }, [url]);
  const loaded = content?.url === url ? content : null;
  const text = loaded?.text?.slice(0, PREVIEW_LIMIT) ?? "";
  return (
    <article className="ws-doc">
      <div className="ws-file-head"><code>{path}</code><a href={url} download={path.split("/").at(-1)} className="ws-pill"><Download size={14} aria-hidden /> Download</a></div>
      {!loaded ? <Empty>Loading</Empty> : loaded.text === null ? <Empty>This file could not be read.</Empty> : path.endsWith(".md") ? <Prose>{text}</Prose> : <pre className="ws-file">{text}</pre>}
      {(loaded?.text?.length ?? 0) > PREVIEW_LIMIT && <Empty>Only the first part is shown. Download the file to see everything.</Empty>}
    </article>
  );
}

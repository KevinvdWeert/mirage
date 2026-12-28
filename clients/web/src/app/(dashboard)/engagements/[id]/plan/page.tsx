"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { AlertTriangle, CheckCircle2, Clock, Loader2, PenLine, XCircle } from "lucide-react";
import { DECLINED_LABEL, isDeclined, isResolved } from "@/lib/objectives";
import { PLAN_DOCUMENTS, isWrittenByPlan } from "@/lib/plan-documents";
import { readRules, type ScopeEntry } from "@/lib/rules-of-engagement";
import { useJson } from "@/lib/use-json";
import { cn } from "@/lib/utils";
import { RenderStructuredDocument } from "@/components/plan/structured-document";

/* eslint-disable @typescript-eslint/no-explicit-any */

// ── Status helpers ─────────────────────────────────────────────────

const statusIcon: Record<string, { icon: typeof CheckCircle2; color: string }> = {
  completed: { icon: CheckCircle2, color: "text-green-800 dark:text-green-400" },
  blocked: { icon: XCircle, color: "text-red-800 dark:text-red-400" },
  declined: { icon: AlertTriangle, color: "text-amber-800 dark:text-amber-400" },
  "in-progress": { icon: Loader2, color: "text-amber-800 dark:text-amber-400" },
  pending: { icon: Clock, color: "text-muted-foreground" },
  cancelled: { icon: XCircle, color: "text-muted-foreground/50" },
};

const severityColor: Record<string, string> = {
  loud: "text-red-800 dark:text-red-400",
  standard: "text-amber-800 dark:text-amber-400",
  careful: "text-yellow-800 dark:text-yellow-400",
  quiet: "text-blue-800 dark:text-blue-400",
  silent: "text-emerald-800 dark:text-emerald-400",
};

// ── Section component ──────────────────────────────────────────────

/** Safely render a value that might be an object instead of a string. */
function SafeText({ value, className }: { value: unknown; className?: string }) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string") return <p className={className}>{value}</p>;
  if (typeof value === "boolean" || typeof value === "number") return <p className={className}>{String(value)}</p>;
  return (
    <pre className="whitespace-pre-wrap text-xs text-foreground/80 rounded bg-muted/50 p-2 font-mono">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
        {title}
      </h3>
      {children}
    </div>
  );
}

function Field({ label, value }: { label: string; value: unknown }) {
  if (value === null || value === undefined || value === "") return null;
  const display = typeof value === "object" ? JSON.stringify(value, null, 2) : String(value);
  const isBlock = display.includes("\n");
  return (
    <div className={isBlock ? "space-y-1 text-sm" : "flex gap-3 text-sm"}>
      <span className="w-40 shrink-0 text-muted-foreground">{label}</span>
      {isBlock ? (
        <pre className="whitespace-pre-wrap text-xs text-foreground/80 rounded bg-muted/50 p-2 font-mono">{display}</pre>
      ) : (
        <span className="text-foreground">{display}</span>
      )}
    </div>
  );
}

// ── OPPLAN renderer ────────────────────────────────────────────────

function RenderOpplan({ data }: { data: any }) {
  const objectives: any[] = data.objectives ?? [];
  const completed = objectives.filter((o: any) => o.status === "completed").length;
  const declined = objectives.filter(isDeclined).length;
  const blocked = objectives.filter(isResolved).length - completed;
  const total = objectives.length;
  const progress = total > 0 ? ((completed + blocked) / total) * 100 : 0;

  return (
    <div className="space-y-6">
      <Section title="Engagement">
        <Field label="Name" value={data.engagement_name} />
        <Field label="Threat Profile" value={data.threat_profile} />
      </Section>

      <Separator className="opacity-30" />

      <Section title="Progress">
        <div className="space-y-2">
          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">
              {completed + blocked}/{total} objectives
            </span>
            <span className="font-medium">{Math.round(progress)}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: `${progress}%` }}
            />
          </div>
          <div className="flex gap-4 text-xs text-muted-foreground">
            <span className="text-green-800 dark:text-green-400">{completed} passed</span>
            <span className="text-red-800 dark:text-red-400">{blocked} blocked</span>
            {declined > 0 && <span className="text-amber-800 dark:text-amber-400">{declined} not tested</span>}
            <span>{total - completed - blocked - declined} remaining</span>
          </div>
        </div>
      </Section>

      {objectives.length > 0 && (
        <>
          <Separator className="opacity-30" />
          <Section title="Objectives">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-20">ID</TableHead>
                  <TableHead>Title</TableHead>
                  <TableHead className="w-28">Phase</TableHead>
                  <TableHead className="w-24">OPSEC</TableHead>
                  <TableHead className="w-24">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {objectives
                  .sort((a: any, b: any) => (a.priority ?? 0) - (b.priority ?? 0))
                  .map((obj: any) => {
                    const st = (isDeclined(obj) ? statusIcon.declined : statusIcon[obj.status]) ?? statusIcon.pending;
                    const StIcon = st.icon;
                    return (
                      <TableRow key={obj.id}>
                        <TableCell className="font-mono text-xs">{obj.id}</TableCell>
                        <TableCell>
                          <div className="text-sm font-medium">{obj.title}</div>
                          {obj.description && (
                            <div className="mt-0.5 text-xs text-muted-foreground line-clamp-2">
                              {obj.description}
                            </div>
                          )}
                          {obj.mitre?.length > 0 && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {obj.mitre.map((t: string) => (
                                <Badge key={t} variant="outline" className="text-[10px] px-1 py-0">
                                  {t}
                                </Badge>
                              ))}
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-xs">{obj.phase}</Badge>
                        </TableCell>
                        <TableCell>
                          <span className={cn("text-xs", severityColor[obj.opsec])}>
                            {obj.opsec ?? "standard"}
                          </span>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1.5">
                            <StIcon className={cn("h-3.5 w-3.5", st.color, obj.status === "in-progress" && "animate-spin")} />
                            <span className={cn("text-xs", st.color)}>{isDeclined(obj) ? DECLINED_LABEL.toLowerCase() : obj.status}</span>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
              </TableBody>
            </Table>
          </Section>
        </>
      )}
    </div>
  );
}

// ── CONOPS renderer ────────────────────────────────────────────────

function RenderConops({ data }: { data: any }) {
  const actors: any[] = data.threat_actors ?? [];
  const killchain: any[] = data.kill_chain ?? [];
  const criteria: string[] = data.success_criteria ?? [];
  const timeline: Record<string, string> = data.phases_timeline ?? {};

  return (
    <div className="space-y-6">
      <Section title="Engagement">
        <Field label="Name" value={data.engagement_name} />
        <Field label="Methodology" value={data.methodology} />
      </Section>

      {data.executive_summary && (
        <>
          <Separator className="opacity-30" />
          <Section title="Executive Summary">
            <SafeText value={data.executive_summary} className="text-sm text-foreground/90 leading-relaxed whitespace-pre-wrap" />
          </Section>
        </>
      )}

      {actors.length > 0 && (
        <>
          <Separator className="opacity-30" />
          <Section title="Threat Actors">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Actor</TableHead>
                  <TableHead>Sophistication</TableHead>
                  <TableHead>Motivation</TableHead>
                  <TableHead>Key TTPs</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {actors.map((a: any, i: number) => (
                  <TableRow key={i}>
                    <TableCell className="font-medium text-sm">{a.name}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-xs">{a.sophistication}</Badge>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{a.motivation}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {(a.ttps ?? []).slice(0, 5).map((t: string) => (
                          <Badge key={t} variant="outline" className="text-[10px] px-1 py-0">{t}</Badge>
                        ))}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Section>
        </>
      )}

      {data.attack_narrative && (
        <>
          <Separator className="opacity-30" />
          <Section title="Attack Narrative">
            <SafeText value={data.attack_narrative} className="text-sm text-foreground/90 leading-relaxed whitespace-pre-wrap" />
          </Section>
        </>
      )}

      {killchain.length > 0 && (
        <>
          <Separator className="opacity-30" />
          <Section title="Kill Chain">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-32">Phase</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead className="w-40">Tools</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {killchain.map((k: any, i: number) => (
                  <TableRow key={i}>
                    <TableCell>
                      <Badge variant="outline" className="text-xs">{k.phase}</Badge>
                    </TableCell>
                    <TableCell className="text-sm">{k.description}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {(k.tools ?? []).join(", ") || "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Section>
        </>
      )}

      {Object.keys(timeline).length > 0 && (
        <>
          <Separator className="opacity-30" />
          <Section title="Timeline">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Phase</TableHead>
                  <TableHead>Duration</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {Object.entries(timeline).map(([phase, range]) => (
                  <TableRow key={phase}>
                    <TableCell className="font-medium text-sm">{phase}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">{range}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Section>
        </>
      )}

      {criteria.length > 0 && (
        <>
          <Separator className="opacity-30" />
          <Section title="Success Criteria">
            <ul className="space-y-1.5">
              {criteria.map((c, i) => (
                <li key={i} className="flex items-start gap-2 text-sm">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-800 dark:text-emerald-400" />
                  <span>{c}</span>
                </li>
              ))}
            </ul>
          </Section>
        </>
      )}

      {data.communication_plan && (
        <>
          <Separator className="opacity-30" />
          <Section title="Communication Plan">
            {typeof data.communication_plan === "string" ? (
              <p className="text-sm text-foreground/90 whitespace-pre-wrap">{data.communication_plan}</p>
            ) : (
              <div className="space-y-2">
                {Object.entries(data.communication_plan).map(([k, v]) => (
                  <Field key={k} label={k.replace(/_/g, " ")} value={v} />
                ))}
              </div>
            )}
          </Section>
        </>
      )}
    </div>
  );
}

// ── ROE renderer ───────────────────────────────────────────────────

const day = (value: Date) => value.toLocaleDateString([], { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

function ScopeTable({ entries }: { entries: ScopeEntry[] }) {
  // Scope from a target you typed in has no types or notes.
  const typed = entries.some((entry) => entry.type), noted = entries.some((entry) => entry.notes);
  return (
    <table className="ws-table">
      <thead><tr><th scope="col">Target</th>{typed && <th scope="col">Type</th>}{noted && <th scope="col">Notes</th>}</tr></thead>
      <tbody>{entries.map((entry) => <tr key={entry.target}><td><code>{entry.target}</code></td>{typed && <td>{entry.type}</td>}{noted && <td>{entry.notes}</td>}</tr>)}</tbody>
    </table>
  );
}

function RenderRoe({ data }: { data: any }) {
  const { inScope, outOfScope: outScope, windows } = readRules(data);
  const prohibited: string[] = data.prohibited_actions ?? [];
  const permitted: string[] = data.permitted_actions ?? [];
  const contacts: any[] = data.escalation_contacts ?? [];

  return (
    <div className="space-y-6">
      <Section title="Engagement Details">
        <Field label="Name" value={data.engagement_name} />
        <Field label="Client" value={data.client} />
        <Field label="Type" value={data.engagement_type} />
        <Field label="Start Date" value={data.start_date} />
        <Field label="End Date" value={data.end_date} />
        <Field label="Testing Window" value={data.testing_window} />
        <Field label="Authorization" value={data.authorization_reference} />
        <Field label="Version" value={data.version} />
        {windows.map((entry) => <Field key={entry.from.getTime()} label="Test window" value={`${day(entry.from)} to ${day(entry.to)}`} />)}
      </Section>

      {inScope.length > 0 && (
        <>
          <Separator className="opacity-30" />
          <Section title="In Scope">
            <ScopeTable entries={inScope} />
          </Section>
        </>
      )}

      {outScope.length > 0 && (
        <>
          <Separator className="opacity-30" />
          <Section title="Out of Scope">
            <ScopeTable entries={outScope} />
          </Section>
        </>
      )}

      {prohibited.length > 0 && (
        <>
          <Separator className="opacity-30" />
          <Section title="Prohibited Actions">
            <ul className="space-y-1.5">
              {prohibited.map((p, i) => (
                <li key={i} className="flex items-start gap-2 text-sm">
                  <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-800 dark:text-red-400" />
                  <span>{p}</span>
                </li>
              ))}
            </ul>
          </Section>
        </>
      )}

      {permitted.length > 0 && (
        <>
          <Separator className="opacity-30" />
          <Section title="Permitted Actions">
            <ul className="space-y-1.5">
              {permitted.map((p, i) => (
                <li key={i} className="flex items-start gap-2 text-sm">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-800 dark:text-emerald-400" />
                  <span>{p}</span>
                </li>
              ))}
            </ul>
          </Section>
        </>
      )}

      {contacts.length > 0 && (
        <>
          <Separator className="opacity-30" />
          <Section title="Escalation Contacts">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Channel</TableHead>
                  <TableHead>Available</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {contacts.map((c: any, i: number) => (
                  <TableRow key={i}>
                    <TableCell className="font-medium text-sm">{c.name}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">{c.role}</TableCell>
                    <TableCell className="font-mono text-xs">{c.channel}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">{c.available ?? "24/7"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Section>
        </>
      )}

      {data.incident_procedure && (
        <>
          <Separator className="opacity-30" />
          <Section title="Incident Procedure">
            <SafeText value={data.incident_procedure} className="text-sm text-foreground/90 whitespace-pre-wrap" />
          </Section>
        </>
      )}

      {data.data_handling && (
        <>
          <Separator className="opacity-30" />
          <Section title="Data Handling">
            <SafeText value={data.data_handling} className="text-sm text-foreground/90 whitespace-pre-wrap" />
          </Section>
        </>
      )}

      {typeof data.cleanup_required === "boolean" && (
        <>
          <Separator className="opacity-30" />
          <Section title="Cleanup">
            <Field label="Cleanup Required" value={data.cleanup_required ? "Yes" : "No"} />
          </Section>
        </>
      )}
    </div>
  );
}

// ── Deconfliction renderer ─────────────────────────────────────────

function RenderDeconfliction({ data }: { data: any }) {
  const identifiers: any[] = data.identifiers ?? [];

  return (
    <div className="space-y-6">
      <Section title="Engagement">
        <Field label="Name" value={data.engagement_name} />
        <Field label="SOC Contact" value={data.soc_contact} />
        <Field label="Deconfliction Code" value={data.deconfliction_code} />
      </Section>

      {identifiers.length > 0 && (
        <>
          <Separator className="opacity-30" />
          <Section title="Red Team Identifiers">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Type</TableHead>
                  <TableHead>Value</TableHead>
                  <TableHead>Description</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {identifiers.map((id: any, i: number) => (
                  <TableRow key={i}>
                    <TableCell>
                      <Badge variant="outline" className="text-xs">{id.type}</Badge>
                    </TableCell>
                    <TableCell className="font-mono text-sm">{id.value}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">{id.description || "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Section>
        </>
      )}

      {data.notification_procedure && (
        <>
          <Separator className="opacity-30" />
          <Section title="Notification Procedure">
            <SafeText value={data.notification_procedure} className="text-sm text-foreground/90 whitespace-pre-wrap" />
          </Section>
        </>
      )}
    </div>
  );
}

// ── Renderer dispatch ──────────────────────────────────────────────

const renderers: Record<string, React.FC<{ data: any }>> = {
  opplan: RenderOpplan,
  conops: RenderConops,
  roe: RenderRoe,
  deconfliction: RenderDeconfliction,
  "threat-profile": RenderStructuredDocument,
  contact: RenderStructuredDocument,
  "data-handling": RenderStructuredDocument,
  abort: RenderStructuredDocument,
  cleanup: RenderStructuredDocument,
};

// ── Page ───────────────────────────────────────────────────────────

export default function PlanPage() {
  const id = String(useParams().id);
  const { data: docs, error } = useJson<Record<string, any>>(`/api/engagements/${id}/plan-docs`, 20_000);
  const [chosen, setChosen] = useState<string | null>(null);
  if (!docs) return <p className="ws-empty">{error ?? "Loading"}</p>;

  const missing = PLAN_DOCUMENTS.filter((document) => !docs[document.key] && isWrittenByPlan(document.key));
  const current = PLAN_DOCUMENTS.find((document) => document.key === chosen) ?? PLAN_DOCUMENTS.find((document) => docs[document.key]) ?? PLAN_DOCUMENTS[0];
  const data = docs[current.key];
  const Renderer = renderers[current.key];
  return (
    <div className="ws-view ws-docs">
      <nav aria-label="Plan documents">
        {PLAN_DOCUMENTS.map((document) => (
          <button key={document.key} type="button" aria-current={document.key === current.key || undefined} onClick={() => setChosen(document.key)}>
            <strong>{document.name}</strong>
            <small>{docs[document.key] ? document.about : "Not written yet"}</small>
            {docs[document.key] && <CheckCircle2 size={15} aria-label="Written" />}
          </button>
        ))}
        {missing.length > 1 && <Link className="ws-pill" href={`/workspace/${id}?mode=plan&write=${missing.map((document) => document.key).join(",")}`}><PenLine size={14} aria-hidden /> Write the {missing.length} missing</Link>}
      </nav>
      <article>
        <div className="ws-lead"><h1>{current.name}</h1><p>{current.purpose}</p></div>
        {data ? <Renderer data={data} /> : isWrittenByPlan(current.key) ? (
          <div className="ws-stack">
            <p>This document is optional and has not been written. The Plan agent can make it from the scope, the plan and the findings. It asks you for what it cannot know.</p>
            <div className="ws-actions"><Link className="ws-pill" data-strong href={`/workspace/${id}?mode=plan&write=${current.key}`}><PenLine size={14} aria-hidden /> Write with the Plan agent</Link></div>
            <p className="ws-note">This opens the workspace with the request filled in. Nothing starts until you send it.</p>
          </div>
        ) : <p className="ws-empty">{current.key === "roe" ? "This engagement has no scope yet. Describe the target to the Plan agent in the workspace." : "Red makes this plan when you give it the first instruction."}</p>}
      </article>
    </div>
  );
}

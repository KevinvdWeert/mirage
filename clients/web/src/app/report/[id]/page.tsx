import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { AuthError, requireAuth } from "@/lib/auth-bridge";
import { readActivity, readEngagementDocuments } from "@/lib/engagement-documents";
import { prisma } from "@/lib/prisma";
import { reportOf } from "@/lib/report";
import { PrintButton } from "./print-button";
import "./report.css";

const findEngagement = cache(async (id: string) => {
  const { userId } = await requireAuth().catch((error: unknown) => { if (error instanceof AuthError) notFound(); throw error; });
  return await prisma.engagement.findFirst({ where: { id, userId } }) ?? notFound();
});

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  return { title: `${(await findEngagement((await params).id)).name} security report` };
}

/** Stands in for the target of engagements that the terminal made. */
const IMPORTED = "imported from CLI";

/** Findings quote the target, so images are named instead of loaded. */
function Body({ children }: { children: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={{
      h1: "h4", h2: "h4", h3: "h5", h4: "h6", h5: "h6",
      img: ({ alt }) => <em>[Image{alt ? `: ${alt}` : ""}]</em>,
    }}>{children}</ReactMarkdown>
  );
}

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const engagement = await findEngagement((await params).id);
  const [documents, activity] = await Promise.all([readEngagementDocuments(engagement.name), readActivity(engagement.name)]);
  const report = reportOf(documents, activity, new Date());

  return (
    <main className="report">
      <PrintButton />
      <header>
        <p>Security assessment report</p>
        <h1>{engagement.name}</h1>
        <dl>
          {engagement.targetValue !== IMPORTED && <div><dt>Target</dt><dd>{engagement.targetValue}</dd></div>}
          {report.window && <div><dt>Test period</dt><dd>{report.window}</dd></div>}
          <div><dt>Report date</dt><dd>{report.date}</dd></div>
          {report.total && <div><dt>Time worked</dt><dd>{report.total}</dd></div>}
        </dl>
      </header>

      <section>
        <h2>Summary</h2>
        <p>{report.summary}</p>
        {report.notes.map((note) => <p key={note} className="report-note">{note}</p>)}
        {report.findings.length > 0 && (
          <table>
            <thead><tr><th>Finding</th><th>Severity</th><th>Status</th></tr></thead>
            <tbody>{report.findings.map((finding) => <tr key={finding.key}><td>{finding.title}</td><td><span className="report-severity" data-severity={finding.severity.toLowerCase()}>{finding.severity}</span></td><td>{finding.status}</td></tr>)}</tbody>
          </table>
        )}
      </section>

      {(report.inScope.length > 0 || report.outOfScope.length > 0) && (
        <section>
          <h2>Scope</h2>
          {report.inScope.length > 0 && <><h3>In scope</h3><ul className="report-hosts">{report.inScope.map((host) => <li key={host}><code>{host}</code></li>)}</ul></>}
          {report.outOfScope.length > 0 && <><h3>Out of scope</h3><ul className="report-hosts">{report.outOfScope.map((host) => <li key={host}><code>{host}</code></li>)}</ul></>}
        </section>
      )}

      {report.objectives.length > 0 && (
        <section>
          <h2>Work performed</h2>
          <table>
            <thead><tr><th>Objective</th><th>Status</th>{report.total && <th>Time</th>}</tr></thead>
            <tbody>{report.objectives.map((objective) => <tr key={objective.id}><td>{objective.title}</td><td>{objective.status}</td>{report.total && <td>{objective.time}</td>}</tr>)}</tbody>
          </table>
          {report.total && <p className="report-small">Times are rounded to whole hours. Objectives can run at the same time, so together they can differ from the total.</p>}
        </section>
      )}

      {report.declined.length > 0 && (
        <section>
          <h2>Not tested</h2>
          <p>{report.declinedReason}</p>
          <ul>{report.declined.map((title) => <li key={title}>{title}</li>)}</ul>
        </section>
      )}

      {report.findings.length > 0 && (
        <section className="report-findings">
          <h2>Findings</h2>
          {report.findings.map((finding) => (
            <article key={finding.key}>
              <h3>{finding.title}</h3>
              <dl>{finding.facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
              <Body>{finding.body}</Body>
            </article>
          ))}
        </section>
      )}
    </main>
  );
}

import { NextResponse } from "next/server";
import { readActivity, readEngagementDocuments } from "@/lib/engagement-documents";
import { findingHeads, savedObjectives, type EngagementSummary } from "@/lib/engagement-overview";
import { reportOf } from "@/lib/report";
import { readEngagementUsage } from "@/lib/usage-data";
import { requireEngagement, respond } from "@/lib/workspace-run/server";

/** Everything the page of one target shows. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return respond(async () => {
    const engagement = await requireEngagement((await params).id);
    const [documents, activity, usage] = await Promise.all([readEngagementDocuments(engagement.name), readActivity(engagement.name), readEngagementUsage(engagement)]);
    const report = reportOf(documents, activity, new Date());
    const summary: EngagementSummary = {
      name: engagement.name, roe: documents.planDocs.roe ?? null, objectives: savedObjectives(documents.planDocs.opplan), findings: findingHeads(documents.findings),
      notes: report.notes, worked: report.total, lastActivity: activity.length ? activity.reduce((last, at) => Math.max(last, at)) : null, usage,
    };
    return NextResponse.json(summary);
  });
}

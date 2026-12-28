import { NextResponse } from "next/server";
import { readActivity, readPlanDocument } from "@/lib/engagement-documents";
import { engagementTimes } from "@/lib/engagement-times";
import { requireEngagement, respond } from "@/lib/workspace-run/server";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return respond(async () => {
    const { name } = await requireEngagement((await params).id);
    const [plan, activity] = await Promise.all([readPlanDocument(name, "opplan"), readActivity(name)]);
    return NextResponse.json(engagementTimes(plan, activity, Date.now()));
  });
}

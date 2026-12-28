import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-bridge";
import { isValidEngagementSlug } from "@/lib/engagement-slug";
import { prisma } from "@/lib/prisma";
import { fillDays, type Usage } from "@/lib/usage";
import { readEngagementUsage, readGatewayUsage, readLimits } from "@/lib/usage-data";
import { respond } from "@/lib/workspace-run/server";

const DAYS = 14;

export async function GET() {
  return respond(async () => {
    const { userId } = await requireAuth();
    const engagements = await prisma.engagement.findMany({ where: { userId }, select: { id: true, name: true } });
    const [limits, gateway, used] = await Promise.all([
      readLimits(), readGatewayUsage(DAYS), Promise.all(engagements.filter(({ name }) => isValidEngagementSlug(name)).map(readEngagementUsage)),
    ]);
    const usage: Usage = {
      limits,
      gateway: gateway && { ...gateway, days: fillDays(gateway.days, DAYS, new Date()) },
      engagements: used.filter((entry) => entry.answers > 0).sort((a, b) => b.written - a.written),
    };
    return NextResponse.json(usage);
  });
}

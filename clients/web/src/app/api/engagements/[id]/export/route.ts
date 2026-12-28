import { readEngagementDocuments } from "@/lib/engagement-documents";
import { engagementMarkdown } from "@/lib/engagement-markdown";
import { requireAuth, AuthError } from "@/lib/auth-bridge";
import { prisma } from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  let userId: string;
  try {
    ({ userId } = await requireAuth());
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    throw e;
  }

  const { id } = await params;
  const engagement = await prisma.engagement.findFirst({
    where: { id, userId },
  });
  if (!engagement) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const format = req.nextUrl.searchParams.get("format") ?? "json";
  // Collect all engagement data
  const exportData: Record<string, unknown> = {
    engagement: {
      id: engagement.id,
      name: engagement.name,
      status: engagement.status,
      targetType: engagement.targetType,
      targetValue: engagement.targetValue,
      createdAt: engagement.createdAt,
      updatedAt: engagement.updatedAt,
    },
    ...await readEngagementDocuments(engagement.name),
  };

  if (format === "json") {
    return new NextResponse(JSON.stringify(exportData, null, 2), {
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="${engagement.name}-export.json"`,
      },
    });
  }

  // Markdown format
  const md = engagementMarkdown(exportData);
  return new NextResponse(md, {
    headers: {
      "Content-Type": "text/markdown",
      "Content-Disposition": `attachment; filename="${engagement.name}-export.md"`,
    },
  });
}

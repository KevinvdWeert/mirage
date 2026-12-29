import { requireAuth, AuthError } from "@/lib/auth-bridge";
import { prisma } from "@/lib/prisma";
import { isValidEngagementSlug } from "@/lib/engagement-slug";
import { refuseWrite } from "@/lib/workspace-run/gate";
import { decide, openRequests } from "@/lib/approvals";
import { NextRequest, NextResponse } from "next/server";

const ACTIONS = new Set(["allow", "deny", "redirect"]);

export async function GET(
  _req: NextRequest,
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

  // The name becomes part of a path; never trust a stored one.
  if (!isValidEngagementSlug(engagement.name)) {
    return NextResponse.json({ error: "Engagement name is not a valid workspace slug" }, { status: 400 });
  }

  return NextResponse.json(openRequests(engagement.name));
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const refused = refuseWrite(req.headers);
  if (refused) return refused;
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

  // The name becomes part of a path; never trust a stored one.
  if (!isValidEngagementSlug(engagement.name)) {
    return NextResponse.json({ error: "Engagement name is not a valid workspace slug" }, { status: 400 });
  }

  let body: {
    request_id?: unknown;
    action?: unknown;
    operator_note?: unknown;
    redirect_args?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const requestId = body.request_id;
  const action = body.action;
  if (typeof requestId !== "string" || !requestId) {
    return NextResponse.json({ error: "request_id required" }, { status: 400 });
  }
  if (typeof action !== "string" || !ACTIONS.has(action)) {
    return NextResponse.json({ error: "action must be one of allow, deny, redirect" }, { status: 400 });
  }

  const operatorNote =
    typeof body.operator_note === "string" ? body.operator_note : "";
  const redirectArgs =
    body.redirect_args !== undefined && body.redirect_args !== null
      ? body.redirect_args
      : null;

  // A redirect with no args is silently treated as a non-redirect (deny) by
  // the backend transport, so reject it here instead of recording a no-op.
  if (
    action === "redirect" &&
    (redirectArgs === null || typeof redirectArgs !== "object" || Array.isArray(redirectArgs))
  ) {
    return NextResponse.json(
      { error: "redirect action requires a redirect_args object" },
      { status: 400 },
    );
  }

  switch (decide(engagement.name, { requestId, action, note: operatorNote, redirectArgs })) {
    case "unknown": return NextResponse.json({ error: "Unknown request_id" }, { status: 404 });
    case "decided": return NextResponse.json({ error: "Request already decided" }, { status: 409 });
    case "ended": return NextResponse.json({ error: "The agent no longer waits for this answer" }, { status: 409 });
    case "ok": return NextResponse.json({ ok: true });
  }
}

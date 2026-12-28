import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-bridge";
import { localService, logFolder, sensorStatus, startSensor, stopSensor } from "@/lib/blue-sensor";
import { assertWriteRequest, GateError } from "@/lib/workspace-run/gate";
import { respond } from "@/lib/workspace-run/server";

export async function GET() {
  return respond(async () => {
    await requireAuth();
    return NextResponse.json(await sensorStatus());
  });
}

export async function POST(request: NextRequest) {
  return respond(async () => {
    assertWriteRequest(request.headers);
    await requireAuth();
    const body: unknown = await request.json().catch(() => null);
    if (typeof body !== "object" || body === null) throw new GateError(400, "Invalid request.");
    const { target, logs, review } = body as Record<string, unknown>;
    await startSensor({ target: localService(target), logs: await logFolder(logs), review: review === true });
    return NextResponse.json({ ok: true }, { status: 202 });
  });
}

export async function DELETE(request: NextRequest) {
  return respond(async () => {
    assertWriteRequest(request.headers);
    await requireAuth();
    await stopSensor();
    return NextResponse.json({ ok: true });
  });
}

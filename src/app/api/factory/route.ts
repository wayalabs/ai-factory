import { NextResponse } from "next/server";
import { getState } from "@/lib/engine/orchestrator";
import { authenticateOperator } from "@/lib/factory/auth";

export async function GET() {
  // Read-only snapshot of a fresh seed. Mutations live on the client session
  // in sandbox mode; this endpoint no longer exposes process-wide writes.
  return NextResponse.json(getState());
}

type ActionBody =
  | { action: "tick" }
  | { action: "reset" }
  | { action: "selectFactory"; factoryId: string }
  | { action: "startMission"; missionId: string };

export async function POST(request: Request) {
  const auth = authenticateOperator(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let body: ActionBody;
  try {
    body = (await request.json()) as ActionBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  // Guarded: even authenticated callers cannot mutate the process-wide
  // sandbox singleton. Durable work goes through /api/factory/runs.
  switch (body.action) {
    case "tick":
    case "reset":
    case "selectFactory":
    case "startMission":
      return NextResponse.json(
        {
          error:
            "Process-wide sandbox mutation is retired. Use the client session in sandbox mode, or POST /api/factory/runs for durable shadow runs.",
        },
        { status: 410 },
      );
    default:
      return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  }
}

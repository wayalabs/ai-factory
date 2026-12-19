import { NextResponse } from "next/server";
import {
  authenticateOperator,
  hasOperatorCredential,
} from "@/lib/factory/auth";
import { getFactoryStatePayload } from "@/lib/factory/control-plane";
import { getFactoryStore } from "@/lib/factory/store";

export const runtime = "nodejs";

export async function GET(request: Request) {
  if (hasOperatorCredential(request)) {
    const auth = authenticateOperator(request);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
  }

  const operator = hasOperatorCredential(request);
  const store = getFactoryStore();
  try {
    const payload = await getFactoryStatePayload({ store, operator });
    return NextResponse.json(payload);
  } catch (err) {
    return NextResponse.json(
      {
        mode: "sandbox",
        configured: Boolean(store),
        sandboxPlayable: true,
        openRuns: [],
        pendingApprovals: [],
        error: err instanceof Error ? err.message : "Failed to load factory state",
      },
      { status: 500 },
    );
  }
}

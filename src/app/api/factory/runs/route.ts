import { NextResponse } from "next/server";
import { createFactoryRun } from "@/lib/factory/control-plane";
import { jsonError, requireOperator, requireStore } from "@/lib/factory/http";
import type { CreateRunRequest } from "@/lib/factory/types-live";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const auth = requireOperator(request);
  if (!auth.ok) return auth.response;

  const held = requireStore();
  if (!held.ok) return held.response;

  let body: CreateRunRequest & {
    idempotencyKey?: string;
    lead?: Record<string, unknown>;
    input?: Record<string, unknown>;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonError("Invalid JSON", 400);
  }

  if (!body?.funnelId || typeof body.funnelId !== "string") {
    return jsonError("funnelId required", 400);
  }

  const headerKey = request.headers.get("idempotency-key")?.trim();
  const result = await createFactoryRun(held.store, {
    ...body,
    idempotencyKey: body.idempotencyKey ?? headerKey ?? undefined,
  });

  if (!result.ok) return jsonError(result.error, result.status);

  return NextResponse.json(
    {
      run: result.run,
      steps: result.detail.steps,
      approvals: result.detail.approvals,
      duplicate: result.duplicate,
    },
    { status: result.status },
  );
}

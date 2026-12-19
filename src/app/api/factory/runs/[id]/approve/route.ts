import { NextResponse } from "next/server";
import { approveFactoryRun } from "@/lib/factory/control-plane";
import { jsonError, requireOperator, requireStore } from "@/lib/factory/http";
import type { ApproveRunRequest } from "@/lib/factory/types-live";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const auth = requireOperator(request);
  if (!auth.ok) return auth.response;

  const held = requireStore();
  if (!held.ok) return held.response;

  let body: ApproveRunRequest;
  try {
    body = (await request.json()) as ApproveRunRequest;
  } catch {
    return jsonError("Invalid JSON", 400);
  }

  if (!body?.stepId || (body.decision !== "approve" && body.decision !== "reject")) {
    return jsonError("stepId and decision (approve|reject) required", 400);
  }

  const { id } = await ctx.params;
  const result = await approveFactoryRun(held.store, id, body, auth.actor);
  if (!result.ok) return jsonError(result.error, result.status);
  return NextResponse.json(result.detail);
}

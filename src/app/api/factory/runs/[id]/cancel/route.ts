import { NextResponse } from "next/server";
import { cancelFactoryRun } from "@/lib/factory/control-plane";
import { jsonError, requireOperator, requireStore } from "@/lib/factory/http";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const auth = requireOperator(request);
  if (!auth.ok) return auth.response;

  const held = requireStore();
  if (!held.ok) return held.response;

  const { id } = await ctx.params;
  const result = await cancelFactoryRun(held.store, id);
  if (!result.ok) return jsonError(result.error, result.status);
  return NextResponse.json(result.run);
}

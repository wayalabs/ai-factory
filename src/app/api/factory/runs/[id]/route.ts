import { NextResponse } from "next/server";
import { getRunDetail } from "@/lib/factory/control-plane";
import { jsonError, requireOperator, requireStore } from "@/lib/factory/http";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const auth = requireOperator(request);
  if (!auth.ok) return auth.response;

  const held = requireStore();
  if (!held.ok) return held.response;

  const { id } = await ctx.params;
  const detail = await getRunDetail(held.store, id);
  if (!detail) return jsonError("Run not found", 404);
  return NextResponse.json(detail);
}

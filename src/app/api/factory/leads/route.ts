import { NextResponse } from "next/server";
import { authenticateLeadIntake } from "@/lib/factory/auth";
import { createFactoryRun } from "@/lib/factory/control-plane";
import { jsonError, requireStore } from "@/lib/factory/http";
import { leadToRunInput, normalizeB2BLead } from "@/lib/factory/leads";
import { factoryMode } from "@/lib/factory/mode";
import { B2B_LEAD_TO_PROPOSAL_ID } from "@/lib/factory/templates";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const auth = authenticateLeadIntake(request);
  if (!auth.ok) return jsonError(auth.error, auth.status);

  const held = requireStore();
  if (!held.ok) return held.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON", 400);
  }

  const parsed = normalizeB2BLead(body);
  if (!parsed.ok) return jsonError(parsed.error, 400);

  const headerKey = request.headers.get("idempotency-key")?.trim();
  const mode = factoryMode();
  const result = await createFactoryRun(held.store, {
    funnelId: B2B_LEAD_TO_PROPOSAL_ID,
    mode,
    idempotencyKey:
      parsed.lead.idempotencyKey ?? headerKey ?? undefined,
    input: leadToRunInput(parsed.lead),
    lead: leadToRunInput(parsed.lead).lead as Record<string, unknown>,
  });

  if (!result.ok) return jsonError(result.error, result.status);

  return NextResponse.json(
    {
      run: result.run,
      steps: result.detail.steps,
      approvals: result.detail.approvals,
      duplicate: result.duplicate,
      lead: parsed.lead,
    },
    { status: result.status },
  );
}

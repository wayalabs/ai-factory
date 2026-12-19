import { NextResponse } from "next/server";
import { authenticateLeadIntake, authenticateOperator } from "./auth";
import { getFactoryStore, type FactoryStore } from "./store";

export function jsonError(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

export function requireOperator(request: Request) {
  const auth = authenticateOperator(request);
  if (!auth.ok) {
    return { ok: false as const, response: jsonError(auth.error, auth.status) };
  }
  return { ok: true as const, actor: auth.actor };
}

export function requireLeadIntake(request: Request) {
  const auth = authenticateLeadIntake(request);
  if (!auth.ok) {
    return { ok: false as const, response: jsonError(auth.error, auth.status) };
  }
  return { ok: true as const, actor: auth.actor };
}

export function requireStore():
  | { ok: true; store: FactoryStore }
  | { ok: false; response: NextResponse } {
  const store = getFactoryStore();
  if (!store) {
    return {
      ok: false,
      response: jsonError("DATABASE_URL is not configured.", 503),
    };
  }
  return { ok: true, store };
}

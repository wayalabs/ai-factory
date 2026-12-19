import { timingSafeEqual } from "node:crypto";
import type { FactoryEnv } from "./mode";

export type OperatorAuthResult =
  | { ok: true; actor: string }
  | { ok: false; status: 401 | 503; error: string };

function readBearer(header: string | null): string | null {
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) {
    // Compare against self to keep timing closer when lengths differ.
    timingSafeEqual(left, left);
    return false;
  }
  return timingSafeEqual(left, right);
}

export function extractOperatorKey(request: Request): string | null {
  const headerKey = request.headers.get("x-factory-admin-key")?.trim();
  if (headerKey) return headerKey;
  return readBearer(request.headers.get("authorization"));
}

export function configuredAdminKey(
  env: FactoryEnv = process.env,
): string | null {
  const key = env.FACTORY_ADMIN_KEY?.trim() ?? "";
  return key.length > 0 ? key : null;
}

export function configuredCronSecret(
  env: FactoryEnv = process.env,
): string | null {
  const key = env.CRON_SECRET?.trim() ?? "";
  return key.length > 0 ? key : null;
}

/**
 * Operator auth for control-plane mutations and shadow/live run endpoints.
 * Accepts FACTORY_ADMIN_KEY via Authorization Bearer or x-factory-admin-key.
 * CRON_SECRET is accepted the same way for scheduled workers.
 */
export function authenticateOperator(
  request: Request,
  env: FactoryEnv = process.env,
): OperatorAuthResult {
  const adminKey = configuredAdminKey(env);
  const cronSecret = configuredCronSecret(env);
  if (!adminKey && !cronSecret) {
    return {
      ok: false,
      status: 503,
      error: "Operator auth is not configured (FACTORY_ADMIN_KEY).",
    };
  }

  const presented = extractOperatorKey(request);
  if (!presented) {
    return { ok: false, status: 401, error: "Operator authentication required." };
  }

  if (adminKey && safeEqual(presented, adminKey)) {
    return { ok: true, actor: "operator" };
  }
  if (cronSecret && safeEqual(presented, cronSecret)) {
    return { ok: true, actor: "cron" };
  }
  return { ok: false, status: 401, error: "Invalid operator credentials." };
}

export function isOperatorAuthenticated(
  request: Request,
  env: FactoryEnv = process.env,
): boolean {
  return authenticateOperator(request, env).ok;
}

/** True when the caller presented a bearer/header key, valid or not. */
export function hasOperatorCredential(request: Request): boolean {
  return Boolean(extractOperatorKey(request));
}

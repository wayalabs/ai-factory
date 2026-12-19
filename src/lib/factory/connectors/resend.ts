import type { FactoryEnv } from "../mode";
import { factoryMode } from "../mode";
import { recipientDomainAllowed } from "./allowlist";

export const RESEND_EMAILS_URL = "https://api.resend.com/emails";

export type ResendSendInput = {
  runId: string;
  stepId: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
};

export type ResendSendResult =
  | {
      ok: true;
      executed: true;
      providerMessageId: string;
      sentAt: string;
      raw: Record<string, unknown>;
    }
  | {
      ok: false;
      executed: false;
      blocked: true;
      error: string;
    };

function envValue(env: FactoryEnv, name: string): string | null {
  const value = env[name]?.trim() ?? "";
  return value.length > 0 ? value : null;
}

export function resendIdempotencyKey(runId: string, stepId: string): string {
  return `${runId}:${stepId}:send_email`;
}

export function resendConfigured(env: FactoryEnv = process.env): boolean {
  return Boolean(envValue(env, "RESEND_API_KEY") && envValue(env, "FACTORY_FROM_EMAIL"));
}

/**
 * Live Resend send. Callers must already have an operator `approve` on the
 * proposal-email step. This function still refuses sandbox/shadow, missing
 * keys, and allowlist misses so a mistaken call cannot leak outbound mail.
 */
export async function sendLiveProposalEmail(
  input: ResendSendInput,
  env: FactoryEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<ResendSendResult> {
  if (factoryMode(env) !== "live") {
    return {
      ok: false,
      executed: false,
      blocked: true,
      error: `FACTORY_MODE=${factoryMode(env)} keeps outbound email draft-only.`,
    };
  }

  const apiKey = envValue(env, "RESEND_API_KEY");
  const from = envValue(env, "FACTORY_FROM_EMAIL");
  if (!apiKey || !from) {
    return {
      ok: false,
      executed: false,
      blocked: true,
      error: "RESEND_API_KEY and FACTORY_FROM_EMAIL must be configured for live send.",
    };
  }

  const allowed = recipientDomainAllowed(input.to, env);
  if (!allowed.ok) {
    return { ok: false, executed: false, blocked: true, error: allowed.error };
  }

  const response = await fetchImpl(RESEND_EMAILS_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": resendIdempotencyKey(input.runId, input.stepId),
    },
    body: JSON.stringify({
      from,
      to: [input.to],
      subject: input.subject,
      text: input.text,
      html: input.html,
    }),
  });

  let payload: Record<string, unknown> = {};
  try {
    const parsed = (await response.json()) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      payload = parsed as Record<string, unknown>;
    }
  } catch {
    payload = {};
  }

  if (!response.ok) {
    const message =
      typeof payload.message === "string"
        ? payload.message
        : `Resend send failed (${response.status}).`;
    return { ok: false, executed: false, blocked: true, error: message };
  }

  const providerMessageId =
    typeof payload.id === "string" && payload.id.trim()
      ? payload.id
      : null;
  if (!providerMessageId) {
    return {
      ok: false,
      executed: false,
      blocked: true,
      error: "Resend response did not include an email id.",
    };
  }

  return {
    ok: true,
    executed: true,
    providerMessageId,
    sentAt: new Date().toISOString(),
    raw: payload,
  };
}

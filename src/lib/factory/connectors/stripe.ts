import type { FactoryEnv } from "../mode";
import { factoryMode } from "../mode";
import { recipientDomainAllowed } from "./allowlist";

export const STRIPE_API_BASE = "https://api.stripe.com/v1";

export type StripeInvoiceInput = {
  runId: string;
  stepId: string;
  bayId: string;
  funnelId: string;
  tenantId: string;
  customerEmail: string;
  customerName: string;
  description: string;
  amountCents: number;
  currency?: string;
};

export type StripeInvoiceResult =
  | {
      ok: true;
      executed: true;
      stripeCustomerId: string;
      stripeInvoiceId: string;
      hostedInvoiceUrl: string | null;
      paymentLinkUrl: string | null;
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

export function stripeInvoiceIdempotencyKey(runId: string, stepId: string): string {
  return `${runId}:${stepId}:create_invoice`;
}

export function stripeConfigured(env: FactoryEnv = process.env): boolean {
  return Boolean(envValue(env, "STRIPE_SECRET_KEY"));
}

function encodeForm(fields: Record<string, string | number | boolean | null | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(fields)) {
    if (value == null) continue;
    params.set(key, String(value));
  }
  return params.toString();
}

async function stripeRequest(
  fetchImpl: typeof fetch,
  secret: string,
  method: "GET" | "POST",
  path: string,
  opts: {
    idempotencyKey?: string;
    form?: Record<string, string | number | boolean | null | undefined>;
    query?: Record<string, string>;
  } = {},
): Promise<{ ok: boolean; status: number; body: Record<string, unknown> }> {
  const url = new URL(`${STRIPE_API_BASE}${path}`);
  if (opts.query) {
    for (const [key, value] of Object.entries(opts.query)) {
      url.searchParams.set(key, value);
    }
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${secret}`,
  };
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
  let body: string | undefined;
  if (method === "POST") {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = encodeForm(opts.form ?? {});
  }
  const response = await fetchImpl(url.toString(), { method, headers, body });
  let parsed: Record<string, unknown> = {};
  try {
    const json = (await response.json()) as unknown;
    if (json && typeof json === "object" && !Array.isArray(json)) {
      parsed = json as Record<string, unknown>;
    }
  } catch {
    parsed = {};
  }
  return { ok: response.ok, status: response.status, body: parsed };
}

function stripeError(body: Record<string, unknown>, status: number): string {
  const err = body.error;
  if (err && typeof err === "object" && !Array.isArray(err)) {
    const message = (err as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  return `Stripe request failed (${status}).`;
}

function asId(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

/**
 * Create or find a Stripe customer, then create + finalize + send an invoice.
 * Callers must already have an operator `approve` on invoice-draft. Sandbox
 * and shadow never reach a write because this function refuses those modes.
 */
export async function createLiveStripeInvoice(
  input: StripeInvoiceInput,
  env: FactoryEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<StripeInvoiceResult> {
  if (factoryMode(env) !== "live") {
    return {
      ok: false,
      executed: false,
      blocked: true,
      error: `FACTORY_MODE=${factoryMode(env)} keeps Stripe invoices draft-only.`,
    };
  }

  const secret = envValue(env, "STRIPE_SECRET_KEY");
  if (!secret) {
    return {
      ok: false,
      executed: false,
      blocked: true,
      error: "STRIPE_SECRET_KEY must be configured for live invoices.",
    };
  }

  const allowed = recipientDomainAllowed(input.customerEmail, env);
  if (!allowed.ok) {
    return { ok: false, executed: false, blocked: true, error: allowed.error };
  }

  if (!Number.isFinite(input.amountCents) || input.amountCents <= 0) {
    return {
      ok: false,
      executed: false,
      blocked: true,
      error: "Invoice amount must be a positive number of cents.",
    };
  }

  const currency = (input.currency ?? "usd").toLowerCase();
  const metadata = {
    "metadata[run_id]": input.runId,
    "metadata[bay_id]": input.bayId,
    "metadata[funnel]": input.funnelId,
    "metadata[tenant_id]": input.tenantId,
  };

  const listed = await stripeRequest(fetchImpl, secret, "GET", "/customers", {
    query: { email: input.customerEmail, limit: "1" },
  });
  if (!listed.ok) {
    return {
      ok: false,
      executed: false,
      blocked: true,
      error: stripeError(listed.body, listed.status),
    };
  }

  let customerId: string | null = null;
  const data = listed.body.data;
  if (Array.isArray(data) && data[0] && typeof data[0] === "object") {
    customerId = asId((data[0] as { id?: unknown }).id);
  }

  if (!customerId) {
    const created = await stripeRequest(fetchImpl, secret, "POST", "/customers", {
      idempotencyKey: `${input.runId}:${input.stepId}:create_customer`,
      form: {
        email: input.customerEmail,
        name: input.customerName,
        ...metadata,
      },
    });
    if (!created.ok) {
      return {
        ok: false,
        executed: false,
        blocked: true,
        error: stripeError(created.body, created.status),
      };
    }
    customerId = asId(created.body.id);
  }

  if (!customerId) {
    return {
      ok: false,
      executed: false,
      blocked: true,
      error: "Stripe customer id missing after create/find.",
    };
  }

  const invoice = await stripeRequest(fetchImpl, secret, "POST", "/invoices", {
    idempotencyKey: stripeInvoiceIdempotencyKey(input.runId, input.stepId),
    form: {
      customer: customerId,
      collection_method: "send_invoice",
      days_until_due: 14,
      auto_advance: false,
      currency,
      description: input.description,
      ...metadata,
    },
  });
  if (!invoice.ok) {
    return {
      ok: false,
      executed: false,
      blocked: true,
      error: stripeError(invoice.body, invoice.status),
    };
  }
  const invoiceId = asId(invoice.body.id);
  if (!invoiceId) {
    return {
      ok: false,
      executed: false,
      blocked: true,
      error: "Stripe invoice id missing after create.",
    };
  }

  const item = await stripeRequest(fetchImpl, secret, "POST", "/invoiceitems", {
    idempotencyKey: `${input.runId}:${input.stepId}:create_invoice_item`,
    form: {
      customer: customerId,
      invoice: invoiceId,
      amount: input.amountCents,
      currency,
      description: input.description,
      ...metadata,
    },
  });
  if (!item.ok) {
    return {
      ok: false,
      executed: false,
      blocked: true,
      error: stripeError(item.body, item.status),
    };
  }

  const finalized = await stripeRequest(
    fetchImpl,
    secret,
    "POST",
    `/invoices/${invoiceId}/finalize`,
    { idempotencyKey: `${input.runId}:${input.stepId}:finalize_invoice` },
  );
  if (!finalized.ok) {
    return {
      ok: false,
      executed: false,
      blocked: true,
      error: stripeError(finalized.body, finalized.status),
    };
  }

  const sent = await stripeRequest(
    fetchImpl,
    secret,
    "POST",
    `/invoices/${invoiceId}/send`,
    { idempotencyKey: `${input.runId}:${input.stepId}:send_invoice` },
  );
  if (!sent.ok) {
    return {
      ok: false,
      executed: false,
      blocked: true,
      error: stripeError(sent.body, sent.status),
    };
  }

  const hostedInvoiceUrl =
    typeof sent.body.hosted_invoice_url === "string"
      ? sent.body.hosted_invoice_url
      : typeof finalized.body.hosted_invoice_url === "string"
        ? finalized.body.hosted_invoice_url
        : null;

  return {
    ok: true,
    executed: true,
    stripeCustomerId: customerId,
    stripeInvoiceId: invoiceId,
    hostedInvoiceUrl,
    paymentLinkUrl: null,
  };
}

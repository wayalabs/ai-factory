import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  approveFactoryRun,
  createFactoryRun,
} from "./control-plane";
import { createMemoryFactoryStore, type FactoryStore } from "./store";
import { B2B_LEAD_TO_PROPOSAL_ID } from "./templates";

const lead = {
  company: "Wayalabs Pilot",
  contactName: "Riley Chen",
  contactEmail: "riley@wayalabs.com",
  need: "demand routing pilot",
  budgetUsd: 4500,
};

function outboundCalls(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls.filter(([url]) => {
    const href = String(url);
    return href.includes("api.resend.com") || href.includes("api.stripe.com");
  });
}

describe("live connectors", () => {
  let store: FactoryStore;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    store = createMemoryFactoryStore();
    fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if (href.includes("api.resend.com")) {
        return new Response(JSON.stringify({ id: "re_live_1" }), { status: 200 });
      }
      if (href.includes("/v1/customers") && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      if (href.endsWith("/v1/customers") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "cus_live_1" }), { status: 200 });
      }
      if (href.endsWith("/v1/invoices") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "in_live_1" }), { status: 200 });
      }
      if (href.includes("/v1/invoiceitems")) {
        return new Response(JSON.stringify({ id: "ii_live_1" }), { status: 200 });
      }
      if (href.includes("/finalize")) {
        return new Response(
          JSON.stringify({
            id: "in_live_1",
            hosted_invoice_url: "https://invoice.stripe.com/i/live_1",
          }),
          { status: 200 },
        );
      }
      if (href.includes("/send")) {
        return new Response(
          JSON.stringify({
            id: "in_live_1",
            hosted_invoice_url: "https://invoice.stripe.com/i/live_1",
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(["sandbox", "shadow"] as const)(
    "%s mode never calls Resend or Stripe write endpoints",
    async (mode) => {
      const env = {
        FACTORY_MODE: mode,
        FACTORY_DAILY_SPEND_CAP_CENTS: "5000",
        RESEND_API_KEY: "re_test_key",
        FACTORY_FROM_EMAIL: "ops@wayalabs.com",
        STRIPE_SECRET_KEY: "sk_test_key",
      };
      const created = await createFactoryRun(
        store,
        { funnelId: B2B_LEAD_TO_PROPOSAL_ID, mode, lead },
        env,
      );
      expect(created.ok).toBe(true);
      if (!created.ok) return;

      const emailApproved = await approveFactoryRun(
        store,
        created.run.id,
        { stepId: "proposal-email", decision: "approve" },
        "operator",
        env,
      );
      expect(emailApproved.ok).toBe(true);
      if (!emailApproved.ok) return;
      expect(emailApproved.detail.steps[1]?.artifacts?.outboundExecuted).toBe(false);
      expect(emailApproved.detail.steps[1]?.artifacts?.sendBlocked).toBe(true);

      const invoiceApproved = await approveFactoryRun(
        store,
        created.run.id,
        { stepId: "invoice-draft", decision: "approve" },
        "operator",
        env,
      );
      expect(invoiceApproved.ok).toBe(true);
      if (!invoiceApproved.ok) return;
      expect(invoiceApproved.detail.status).toBe("completed");
      expect(invoiceApproved.detail.steps[2]?.artifacts?.chargeBlocked).toBe(true);
      expect(outboundCalls(fetchMock)).toHaveLength(0);
    },
  );

  it("live mode + approval calls Resend and Stripe with idempotency keys and waits for proof", async () => {
    const env = {
      FACTORY_MODE: "live",
      FACTORY_DAILY_SPEND_CAP_CENTS: "5000",
      RESEND_API_KEY: "re_test_key",
      FACTORY_FROM_EMAIL: "ops@wayalabs.com",
      STRIPE_SECRET_KEY: "sk_test_key",
      FACTORY_LIVE_ALLOWLIST_DOMAINS: "wayalabs.com",
    };
    const created = await createFactoryRun(
      store,
      { funnelId: B2B_LEAD_TO_PROPOSAL_ID, mode: "live", lead },
      env,
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(outboundCalls(fetchMock)).toHaveLength(0);

    const emailApproved = await approveFactoryRun(
      store,
      created.run.id,
      { stepId: "proposal-email", decision: "approve" },
      "operator",
      env,
    );
    expect(emailApproved.ok).toBe(true);
    if (!emailApproved.ok) return;
    expect(emailApproved.detail.steps[1]?.artifacts?.outboundExecuted).toBe(true);
    expect(emailApproved.detail.steps[1]?.artifacts?.providerMessageId).toBe("re_live_1");

    const resendCall = fetchMock.mock.calls.find(([url]) =>
      String(url).includes("api.resend.com/emails"),
    );
    expect(resendCall).toBeTruthy();
    const resendHeaders = (resendCall?.[1] as RequestInit).headers as Record<string, string>;
    expect(resendHeaders["Idempotency-Key"]).toBe(
      `${created.run.id}:proposal-email:send_email`,
    );

    const invoiceApproved = await approveFactoryRun(
      store,
      created.run.id,
      { stepId: "invoice-draft", decision: "approve" },
      "operator",
      env,
    );
    expect(invoiceApproved.ok).toBe(true);
    if (!invoiceApproved.ok) return;
    expect(invoiceApproved.detail.status).toBe("waiting_proof");
    expect(invoiceApproved.detail.steps[2]?.status).toBe("waiting_proof");
    expect(invoiceApproved.detail.steps[2]?.artifacts?.stripeInvoiceId).toBe("in_live_1");
    expect(invoiceApproved.detail.steps[2]?.artifacts?.hostedInvoiceUrl).toBe(
      "https://invoice.stripe.com/i/live_1",
    );

    const invoiceCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith("/v1/invoices") &&
        (init as RequestInit | undefined)?.method === "POST",
    );
    expect(invoiceCall).toBeTruthy();
    const invoiceHeaders = (invoiceCall?.[1] as RequestInit).headers as Record<string, string>;
    expect(invoiceHeaders["Idempotency-Key"]).toBe(
      `${created.run.id}:invoice-draft:create_invoice`,
    );
  });

  it("blocks live send when the recipient domain is not allowlisted", async () => {
    const env = {
      FACTORY_MODE: "live",
      FACTORY_DAILY_SPEND_CAP_CENTS: "5000",
      RESEND_API_KEY: "re_test_key",
      FACTORY_FROM_EMAIL: "ops@wayalabs.com",
      STRIPE_SECRET_KEY: "sk_test_key",
      FACTORY_LIVE_ALLOWLIST_DOMAINS: "wayalabs.com",
    };
    const created = await createFactoryRun(
      store,
      {
        funnelId: B2B_LEAD_TO_PROPOSAL_ID,
        mode: "live",
        lead: { ...lead, contactEmail: "riley@not-allowed.example" },
      },
      env,
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const denied = await approveFactoryRun(
      store,
      created.run.id,
      { stepId: "proposal-email", decision: "approve" },
      "operator",
      env,
    );
    expect(denied.ok).toBe(false);
    if (denied.ok) return;
    expect(denied.status).toBe(409);
    expect(denied.error).toMatch(/ALLOWLIST|not on FACTORY_LIVE_ALLOWLIST/i);
    expect(outboundCalls(fetchMock)).toHaveLength(0);
  });
});

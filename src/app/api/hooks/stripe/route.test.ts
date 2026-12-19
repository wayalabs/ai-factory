import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as ingestStripe } from "./route";
import {
  approveFactoryRun,
  createFactoryRun,
} from "@/lib/factory/control-plane";
import {
  createMemoryFactoryStore,
  setFactoryStoreForTests,
  type FactoryStore,
} from "@/lib/factory/store";
import { B2B_LEAD_TO_PROPOSAL_ID } from "@/lib/factory/templates";

const secret = "whsec_phase3_test";

function sign(body: string, ts = Math.floor(Date.now() / 1000)) {
  const v1 = createHmac("sha256", secret)
    .update(`${ts}.${body}`, "utf8")
    .digest("hex");
  return `t=${ts},v1=${v1}`;
}

async function waitingProofRun(store: FactoryStore) {
  const env = {
    FACTORY_MODE: "shadow",
    FACTORY_DAILY_SPEND_CAP_CENTS: "5000",
  };
  const created = await createFactoryRun(
    store,
    {
      funnelId: B2B_LEAD_TO_PROPOSAL_ID,
      mode: "shadow",
      lead: {
        company: "Wayalabs Pilot",
        contactName: "Riley Chen",
        contactEmail: "riley@wayalabs.com",
        need: "demand routing pilot",
        budgetUsd: 4500,
      },
    },
    env,
  );
  if (!created.ok) throw new Error(created.error);
  await approveFactoryRun(
    store,
    created.run.id,
    { stepId: "proposal-email", decision: "approve" },
    "operator",
    env,
  );
  await approveFactoryRun(
    store,
    created.run.id,
    { stepId: "invoice-draft", decision: "approve" },
    "operator",
    env,
  );
  // Shadow approvals complete the run; force waiting_proof to model live invoices.
  await store.updateRun(created.run.id, {
    status: "waiting_proof",
    updatedAt: new Date().toISOString(),
  });
  const invoice = await store.getStep(created.run.id, "invoice-draft");
  if (invoice) {
    await store.upsertStep({
      ...invoice,
      status: "waiting_proof",
      updatedAt: new Date().toISOString(),
    });
  }
  return created.run.id;
}

describe("Stripe invoice.paid proof completion", () => {
  let store: FactoryStore;

  beforeEach(() => {
    store = createMemoryFactoryStore();
    setFactoryStoreForTests(store);
    process.env.STRIPE_WEBHOOK_SECRET = secret;
  });

  afterEach(() => {
    setFactoryStoreForTests(null);
    delete process.env.STRIPE_WEBHOOK_SECRET;
  });

  it("auto-completes a waiting_proof run once and ignores replays", async () => {
    const runId = await waitingProofRun(store);
    const event = {
      id: "evt_invoice_paid_1",
      type: "invoice.paid",
      data: {
        object: {
          id: "in_live_1",
          amount_paid: 450000,
          currency: "usd",
          payment_intent: "pi_live_1",
          metadata: { run_id: runId },
        },
      },
    };
    const body = JSON.stringify(event);
    const first = await ingestStripe(
      new Request("http://localhost/api/hooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": sign(body) },
        body,
      }),
    );
    expect(first.status).toBe(200);
    const firstBody = await first.json();
    expect(firstBody.duplicate).toBe(false);
    expect(firstBody.evidenceOnly).toBe(false);
    expect(firstBody.ledgerEntryId).toBeTruthy();

    const completed = await store.getRun(runId);
    expect(completed?.status).toBe("completed");
    expect(completed?.proofEventId).toBe(firstBody.proofEventId);
    const invoice = await store.getStep(runId, "invoice-draft");
    expect(invoice?.status).toBe("succeeded");
    expect(invoice?.artifacts?.proofEventId).toBe(firstBody.proofEventId);

    const credit = await store.findCreditByCommerceKey("wayalabs", "stripe:pi:pi_live_1");
    expect(credit?.amountCents).toBe(450000);

    const replay = await ingestStripe(
      new Request("http://localhost/api/hooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": sign(body) },
        body,
      }),
    );
    expect(replay.status).toBe(200);
    const replayBody = await replay.json();
    expect(replayBody.duplicate).toBe(true);
    expect(replayBody.ledgerEntryId).toBe(firstBody.ledgerEntryId);

    const still = await store.findCreditByCommerceKey("wayalabs", "stripe:pi:pi_live_1");
    expect(still?.id).toBe(credit?.id);
    expect((await store.getRun(runId))?.status).toBe("completed");
  });
});

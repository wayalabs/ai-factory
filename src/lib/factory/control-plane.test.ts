import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  approveFactoryRun,
  cancelFactoryRun,
  createFactoryRun,
  getFactoryStatePayload,
} from "./control-plane";
import { createMemoryFactoryStore, type FactoryStore } from "./store";
import { B2B_LEAD_TO_PROPOSAL_ID, FLASH_DROP_ID } from "./templates";

describe("control plane", () => {
  let store: FactoryStore;
  const env = {
    FACTORY_MODE: "shadow",
    FACTORY_DAILY_SPEND_CAP_CENTS: "5000",
  };

  beforeEach(() => {
    store = createMemoryFactoryStore();
  });

  afterEach(() => {
    store = createMemoryFactoryStore();
  });

  it("creates a B2B shadow run and pauses at the proposal approval gate", async () => {
    const result = await createFactoryRun(
      store,
      { funnelId: B2B_LEAD_TO_PROPOSAL_ID, mode: "shadow" },
      env,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.status).toBe(201);
    expect(result.run.status).toBe("waiting_approval");
    expect(result.detail.steps[0]?.status).toBe("succeeded");
    expect(result.detail.steps[1]?.status).toBe("waiting_approval");
    expect(result.detail.approvals.some((a) => a.decision == null)).toBe(true);
    const email = result.detail.steps[1]?.artifacts?.email as { subject?: string };
    expect(email?.subject).toBeTruthy();
  });

  it("enforces FACTORY_MODE so sandbox cannot launch shadow runs", async () => {
    const result = await createFactoryRun(
      store,
      { funnelId: B2B_LEAD_TO_PROPOSAL_ID, mode: "shadow" },
      { FACTORY_MODE: "sandbox" },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(409);
  });

  it("replays create by idempotency key", async () => {
    const first = await createFactoryRun(
      store,
      {
        funnelId: B2B_LEAD_TO_PROPOSAL_ID,
        mode: "shadow",
        idempotencyKey: "idem-1",
      },
      env,
    );
    const second = await createFactoryRun(
      store,
      {
        funnelId: B2B_LEAD_TO_PROPOSAL_ID,
        mode: "shadow",
        idempotencyKey: "idem-1",
      },
      env,
    );
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.duplicate).toBe(true);
    expect(second.run.id).toBe(first.run.id);
    expect(second.status).toBe(200);
  });

  it("approves the proposal gate and pauses again at the invoice draft", async () => {
    const created = await createFactoryRun(
      store,
      { funnelId: B2B_LEAD_TO_PROPOSAL_ID, mode: "shadow" },
      env,
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const approved = await approveFactoryRun(
      store,
      created.run.id,
      { stepId: "proposal-email", decision: "approve", note: "looks good" },
      "operator",
      env,
    );
    expect(approved.ok).toBe(true);
    if (!approved.ok) return;
    expect(approved.detail.status).toBe("waiting_approval");
    expect(approved.detail.steps[1]?.status).toBe("succeeded");
    expect(approved.detail.steps[1]?.artifacts?.outboundExecuted).toBe(false);
    expect(approved.detail.steps[2]?.status).toBe("waiting_approval");
    const proposalApproval = approved.detail.approvals.find(
      (row) => row.stepId === "proposal-email",
    );
    expect(proposalApproval?.decision).toBe("approve");
    expect(proposalApproval?.actor).toBe("operator");
    expect(proposalApproval?.note).toBe("looks good");
    expect(proposalApproval?.decidedAt).toBeTruthy();
  });

  it("rejects a waiting draft and fails the run", async () => {
    const created = await createFactoryRun(
      store,
      { funnelId: FLASH_DROP_ID, mode: "shadow" },
      env,
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const rejected = await approveFactoryRun(
      store,
      created.run.id,
      { stepId: "offer-draft", decision: "reject", note: "off brand" },
      "operator",
      env,
    );
    expect(rejected.ok).toBe(true);
    if (!rejected.ok) return;
    expect(rejected.detail.status).toBe("failed");
    expect(rejected.detail.steps.find((s) => s.stepId === "offer-draft")?.status).toBe(
      "failed",
    );
  });

  it("blocks execution when the daily spend cap is already exceeded", async () => {
    await store.insertSpend({
      id: "spend-1",
      tenantId: "wayalabs",
      runId: null,
      stepId: null,
      kind: "llm",
      amountCents: 50,
      provider: "openai",
      createdAt: new Date().toISOString(),
    });
    const result = await createFactoryRun(
      store,
      { funnelId: B2B_LEAD_TO_PROPOSAL_ID, mode: "shadow" },
      { FACTORY_MODE: "shadow", FACTORY_DAILY_SPEND_CAP_CENTS: "50" },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(429);
    expect(result.error).toMatch(/spend cap/i);
  });

  it("cancels an active waiting run", async () => {
    const created = await createFactoryRun(
      store,
      { funnelId: B2B_LEAD_TO_PROPOSAL_ID, mode: "shadow" },
      env,
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const cancelled = await cancelFactoryRun(store, created.run.id);
    expect(cancelled.ok).toBe(true);
    if (!cancelled.ok) return;
    expect(cancelled.run.status).toBe("cancelled");
  });

  it("hides production runs from unauthenticated state reads", async () => {
    await createFactoryRun(
      store,
      { funnelId: B2B_LEAD_TO_PROPOSAL_ID, mode: "shadow" },
      env,
    );
    const visitor = await getFactoryStatePayload({
      store,
      operator: false,
      env,
    });
    expect(visitor.openRuns).toEqual([]);
    const operator = await getFactoryStatePayload({
      store,
      operator: true,
      env,
    });
    expect(operator.openRuns.length).toBe(1);
  });
});

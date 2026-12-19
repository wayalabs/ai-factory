import { randomUUID } from "node:crypto";
import { listRecentProofs } from "./ingest";
import { createFactorySql } from "./db";
import type { FactoryEnv } from "./mode";
import {
  dailySpendCapCents,
  factoryMode,
  modeAllowed,
  parseRequestedMode,
  utcDayStartIso,
} from "./mode";
import type { FactoryStore, StoredApproval, StoredRun, StoredStep } from "./store";
import {
  getFunnelTemplate,
  stepIdempotencyKey,
  type FunnelTemplate,
} from "./templates";
import type {
  ApproveRunRequest,
  CreateRunRequest,
  FactoryMode,
  FactoryRun,
} from "./types-live";
import { artifactCostCents, executeShadowStep } from "./workers";
import {
  resendConfigured,
  sendLiveProposalEmail,
} from "./connectors/resend";
import {
  createLiveStripeInvoice,
  stripeConfigured,
} from "./connectors/stripe";
import { recipientDomainAllowed } from "./connectors/allowlist";

export const DEFAULT_TENANT_ID = "wayalabs";

export type ControlPlaneError = {
  ok: false;
  status: number;
  error: string;
};

export type RunDetail = FactoryRun & {
  steps: Array<{
    runId: string;
    stepId: string;
    bayId: string;
    agentId: string;
    role: string;
    mode: FactoryMode;
    toolsAllowed: string[];
    input: Record<string, unknown>;
    status: StoredStep["status"];
    title?: string;
    artifacts: Record<string, unknown> | null;
    error: string | null;
    idempotencyKey: string;
  }>;
  approvals: StoredApproval[];
};

function toFactoryRun(run: StoredRun): FactoryRun {
  return {
    id: run.id,
    tenantId: run.tenantId,
    bayId: run.bayId,
    funnelId: run.funnelId,
    mode: run.mode,
    status: run.status,
    stepIndex: run.stepIndex,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
  };
}

function nowIso() {
  return new Date().toISOString();
}

async function spendGuard(
  store: FactoryStore,
  env: FactoryEnv,
): Promise<ControlPlaneError | null> {
  const cap = dailySpendCapCents(env);
  const spent = await store.dailySpendCents(DEFAULT_TENANT_ID, utcDayStartIso());
  if (spent >= cap) {
    return {
      ok: false,
      status: 429,
      error: `Daily spend cap reached (${spent}/${cap} cents). Kill-switch engaged.`,
    };
  }
  return null;
}

async function recordSpend(
  store: FactoryStore,
  runId: string,
  stepId: string,
  amountCents: number,
  provider: string | null,
) {
  if (amountCents <= 0) return;
  await store.insertSpend({
    id: randomUUID(),
    tenantId: DEFAULT_TENANT_ID,
    runId,
    stepId,
    kind: "llm",
    amountCents,
    provider,
    createdAt: nowIso(),
  });
}

async function ensureQueuedSteps(
  store: FactoryStore,
  run: StoredRun,
  template: FunnelTemplate,
) {
  const existing = await store.listSteps(run.id);
  if (existing.length > 0) return existing;
  const created: StoredStep[] = [];
  for (const [index, step] of template.steps.entries()) {
    const row: StoredStep = {
      id: randomUUID(),
      runId: run.id,
      stepId: step.stepId,
      stepIndex: index,
      bayId: template.bayId,
      agentId: step.agentId,
      role: step.role,
      mode: run.mode,
      toolsAllowed: step.toolsAllowed,
      input: run.input,
      status: "queued",
      artifacts: null,
      error: null,
      idempotencyKey: stepIdempotencyKey(run.id, step.stepId, step.verb),
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    created.push(await store.upsertStep(row));
  }
  return created;
}

async function advanceRun(
  store: FactoryStore,
  run: StoredRun,
  env: FactoryEnv,
): Promise<StoredRun> {
  const template = getFunnelTemplate(run.funnelId);
  if (!template) {
    return store.updateRun(run.id, { status: "failed", updatedAt: nowIso() });
  }

  let current = await store.updateRun(run.id, {
    status: "active",
    updatedAt: nowIso(),
  });
  const steps = await ensureQueuedSteps(store, current, template);

  for (const stepTemplate of template.steps) {
    const stored = (await store.getStep(current.id, stepTemplate.stepId)) ??
      steps.find((s) => s.stepId === stepTemplate.stepId);
    if (!stored) continue;

    if (stored.status === "succeeded" || stored.status === "cancelled") {
      continue;
    }
    if (stored.status === "waiting_approval") {
      return store.updateRun(current.id, {
        status: "waiting_approval",
        stepIndex: stored.stepIndex,
        updatedAt: nowIso(),
      });
    }
    if (stored.status === "waiting_proof") {
      return store.updateRun(current.id, {
        status: "waiting_proof",
        stepIndex: stored.stepIndex,
        updatedAt: nowIso(),
      });
    }
    if (stored.status === "failed") {
      return store.updateRun(current.id, {
        status: "failed",
        stepIndex: stored.stepIndex,
        updatedAt: nowIso(),
      });
    }

    const prior = await store.getStepByIdempotency(stored.idempotencyKey);
    if (
      prior &&
      prior.status !== "queued" &&
      prior.status !== "running" &&
      prior.artifacts
    ) {
      continue;
    }

    const blocked = await spendGuard(store, env);
    if (blocked) {
      await store.upsertStep({
        ...stored,
        status: "failed",
        error: blocked.error,
        updatedAt: nowIso(),
      });
      return store.updateRun(current.id, {
        status: "failed",
        stepIndex: stored.stepIndex,
        updatedAt: nowIso(),
      });
    }

    await store.upsertStep({
      ...stored,
      status: "running",
      updatedAt: nowIso(),
    });

    const priorArtifacts: Record<string, Record<string, unknown>> = {};
    for (const done of await store.listSteps(current.id)) {
      if (done.artifacts) priorArtifacts[done.stepId] = done.artifacts;
    }

    const result = await executeShadowStep({
      runId: current.id,
      mode: current.mode,
      template,
      step: stepTemplate,
      input: current.input,
      priorArtifacts,
      env,
    });

    const cost = artifactCostCents(result.artifacts);
    const provider =
      typeof result.artifacts?.llmProvider === "string"
        ? result.artifacts.llmProvider
        : null;
    await recordSpend(store, current.id, stored.stepId, cost, provider);

    const nextStatus = result.status;
    await store.upsertStep({
      ...stored,
      status: nextStatus,
      artifacts: result.artifacts ?? null,
      error: result.error ?? null,
      updatedAt: nowIso(),
    });

    if (nextStatus === "waiting_approval") {
      const pending = (await store.listApprovals(current.id)).find(
        (row) => row.stepId === stored.stepId && row.decision == null,
      );
      if (!pending) {
        await store.insertApproval({
          id: randomUUID(),
          runId: current.id,
          stepId: stored.stepId,
          decision: null,
          actor: null,
          note: null,
          createdAt: nowIso(),
          decidedAt: null,
        });
      }
      return store.updateRun(current.id, {
        status: "waiting_approval",
        stepIndex: stored.stepIndex,
        updatedAt: nowIso(),
      });
    }

    if (nextStatus === "failed") {
      return store.updateRun(current.id, {
        status: "failed",
        stepIndex: stored.stepIndex,
        updatedAt: nowIso(),
      });
    }

    current = await store.updateRun(current.id, {
      status: "active",
      stepIndex: stored.stepIndex + 1,
      updatedAt: nowIso(),
    });
  }

  return store.updateRun(current.id, {
    status: "completed",
    stepIndex: template.steps.length,
    updatedAt: nowIso(),
  });
}

export async function getRunDetail(
  store: FactoryStore,
  runId: string,
): Promise<RunDetail | null> {
  const run = await store.getRun(runId);
  if (!run) return null;
  const template = getFunnelTemplate(run.funnelId);
  const steps = await store.listSteps(runId);
  const approvals = await store.listApprovals(runId);
  return {
    ...toFactoryRun(run),
    steps: steps.map((step) => ({
      runId: step.runId,
      stepId: step.stepId,
      bayId: step.bayId,
      agentId: step.agentId,
      role: step.role,
      mode: step.mode,
      toolsAllowed: step.toolsAllowed,
      input: step.input,
      status: step.status,
      title: template?.steps.find((s) => s.stepId === step.stepId)?.title,
      artifacts: step.artifacts,
      error: step.error,
      idempotencyKey: step.idempotencyKey,
    })),
    approvals,
  };
}

export async function createFactoryRun(
  store: FactoryStore,
  body: CreateRunRequest & {
    idempotencyKey?: string;
    lead?: Record<string, unknown>;
    input?: Record<string, unknown>;
  },
  env: FactoryEnv = process.env,
): Promise<
  | { ok: true; status: 200 | 201; run: FactoryRun; detail: RunDetail; duplicate: boolean }
  | ControlPlaneError
> {
  const template = getFunnelTemplate(body.funnelId);
  if (!template) {
    return { ok: false, status: 400, error: `Unknown funnelId: ${body.funnelId}` };
  }

  const ceiling = factoryMode(env);
  const requested = parseRequestedMode(
    body.mode,
    ceiling === "sandbox" ? "sandbox" : ceiling === "live" ? "live" : "shadow",
  );
  if (!requested) {
    return { ok: false, status: 400, error: "Invalid mode" };
  }
  if (!modeAllowed(requested, ceiling)) {
    return {
      ok: false,
      status: 409,
      error: `FACTORY_MODE=${ceiling} cannot launch a ${requested} run.`,
    };
  }
  const blocked = await spendGuard(store, env);
  if (blocked) return blocked;

  const idempotencyKey = body.idempotencyKey?.trim() || null;
  if (idempotencyKey) {
    const existing = await store.findRunByIdempotency(
      DEFAULT_TENANT_ID,
      idempotencyKey,
    );
    if (existing) {
      const detail = await getRunDetail(store, existing.id);
      return {
        ok: true,
        status: 200,
        run: toFactoryRun(existing),
        detail: detail!,
        duplicate: true,
      };
    }
  }

  const createdAt = nowIso();
  const input = {
    ...(body.input ?? {}),
    ...(body.lead ? { lead: body.lead } : {}),
  };
  const run = await store.insertRun({
    id: randomUUID(),
    tenantId: DEFAULT_TENANT_ID,
    bayId: template.bayId,
    funnelId: template.funnelId,
    mode: requested,
    status: "pending",
    stepIndex: 0,
    idempotencyKey,
    input,
    proofEventId: null,
    createdAt,
    updatedAt: createdAt,
  });

  await ensureQueuedSteps(store, run, template);
  const advanced = await advanceRun(store, run, env);
  const detail = await getRunDetail(store, advanced.id);
  return {
    ok: true,
    status: 201,
    run: toFactoryRun(advanced),
    detail: detail!,
    duplicate: false,
  };
}

export async function approveFactoryRun(
  store: FactoryStore,
  runId: string,
  body: ApproveRunRequest,
  actor: string,
  env: FactoryEnv = process.env,
): Promise<{ ok: true; detail: RunDetail } | ControlPlaneError> {
  const run = await store.getRun(runId);
  if (!run) return { ok: false, status: 404, error: "Run not found" };
  if (run.status === "cancelled" || run.status === "completed") {
    return { ok: false, status: 409, error: `Run is ${run.status}` };
  }

  const step = await store.getStep(runId, body.stepId);
  if (!step) return { ok: false, status: 404, error: "Step not found" };
  if (step.status !== "waiting_approval") {
    return { ok: false, status: 409, error: "Step not waiting for approval" };
  }

  const pending = (await store.listApprovals(runId)).find(
    (row) => row.stepId === body.stepId && row.decision == null,
  );
  if (!pending) {
    return { ok: false, status: 409, error: "No pending approval for step" };
  }

  await store.updateApproval(pending.id, {
    decision: body.decision,
    actor,
    note: body.note ?? null,
    decidedAt: nowIso(),
  });

  if (body.decision === "reject") {
    await store.upsertStep({
      ...step,
      status: "failed",
      error: body.note?.trim() || "Rejected by operator",
      updatedAt: nowIso(),
    });
    await store.updateRun(runId, { status: "failed", updatedAt: nowIso() });
    const detail = await getRunDetail(store, runId);
    return { ok: true, detail: detail! };
  }

  const liveCeiling = factoryMode(env) === "live" && run.mode === "live";
  const approvedAt = nowIso();

  if (liveCeiling && body.stepId === "proposal-email") {
    const executed = await executeLiveProposalSend(run, step, env);
    if (!executed.ok) {
      await store.upsertStep({
        ...step,
        status: "failed",
        artifacts: {
          ...(step.artifacts ?? {}),
          approved: true,
          outboundExecuted: false,
          sendBlocked: true,
          approvedAt,
        },
        error: executed.error,
        updatedAt: nowIso(),
      });
      await store.updateRun(runId, { status: "failed", updatedAt: nowIso() });
      return { ok: false, status: 409, error: executed.error };
    }
    await store.upsertStep({
      ...step,
      status: "succeeded",
      artifacts: {
        ...(step.artifacts ?? {}),
        approved: true,
        approvedAt,
        ...executed.artifacts,
      },
      error: null,
      updatedAt: nowIso(),
    });
  } else if (liveCeiling && body.stepId === "invoice-draft") {
    const executed = await executeLiveInvoice(run, step, env);
    if (!executed.ok) {
      await store.upsertStep({
        ...step,
        status: "failed",
        artifacts: {
          ...(step.artifacts ?? {}),
          approved: true,
          outboundExecuted: false,
          chargeBlocked: true,
          approvedAt,
        },
        error: executed.error,
        updatedAt: nowIso(),
      });
      await store.updateRun(runId, { status: "failed", updatedAt: nowIso() });
      return { ok: false, status: 409, error: executed.error };
    }
    if (executed.waitingProof) {
      await store.upsertStep({
        ...step,
        status: "waiting_proof",
        artifacts: {
          ...(step.artifacts ?? {}),
          approved: true,
          approvedAt,
          ...executed.artifacts,
        },
        error: null,
        updatedAt: nowIso(),
      });
      await store.updateRun(runId, {
        status: "waiting_proof",
        stepIndex: step.stepIndex,
        updatedAt: nowIso(),
      });
      const detail = await getRunDetail(store, runId);
      return { ok: true, detail: detail! };
    }
    await store.upsertStep({
      ...step,
      status: "succeeded",
      artifacts: {
        ...(step.artifacts ?? {}),
        approved: true,
        approvedAt,
        ...executed.artifacts,
      },
      error: null,
      updatedAt: nowIso(),
    });
  } else {
    // Shadow/sandbox (and live without connector keys): record the human gate
    // and never send or charge.
    await store.upsertStep({
      ...step,
      status: "succeeded",
      artifacts: {
        ...(step.artifacts ?? {}),
        approved: true,
        outboundExecuted: false,
        sendBlocked: step.stepId === "proposal-email" ? true : step.artifacts?.sendBlocked,
        chargeBlocked:
          step.stepId === "invoice-draft" ? true : step.artifacts?.chargeBlocked,
        draftOnly: true,
        approvedAt,
      },
      updatedAt: nowIso(),
    });
  }

  const advanced = await advanceRun(
    store,
    (await store.getRun(runId))!,
    env,
  );
  const detail = await getRunDetail(store, advanced.id);
  return { ok: true, detail: detail! };
}

function leadEmailFromRun(run: StoredRun, step: StoredStep): string {
  const lead = (run.input.lead ?? step.input.lead ?? run.input) as {
    contactEmail?: unknown;
  };
  const artifactsEmail = step.artifacts?.email as { to?: unknown } | undefined;
  if (typeof artifactsEmail?.to === "string" && artifactsEmail.to.trim()) {
    return artifactsEmail.to.trim();
  }
  if (typeof lead.contactEmail === "string") return lead.contactEmail.trim();
  return "";
}

function leadFromRun(run: StoredRun): {
  company: string;
  contactName: string;
  contactEmail: string;
  need: string;
  budgetUsd: number;
} {
  const lead = (run.input.lead ?? run.input) as Record<string, unknown>;
  return {
    company: typeof lead.company === "string" ? lead.company : "Customer",
    contactName: typeof lead.contactName === "string" ? lead.contactName : "Contact",
    contactEmail:
      typeof lead.contactEmail === "string" ? lead.contactEmail : "",
    need: typeof lead.need === "string" ? lead.need : "B2B pilot",
    budgetUsd:
      typeof lead.budgetUsd === "number" && lead.budgetUsd > 0
        ? lead.budgetUsd
        : 0,
  };
}

async function executeLiveProposalSend(
  run: StoredRun,
  step: StoredStep,
  env: FactoryEnv,
): Promise<
  | { ok: true; artifacts: Record<string, unknown> }
  | { ok: false; error: string }
> {
  const email = (step.artifacts?.email ?? {}) as {
    to?: string;
    subject?: string;
    body?: string;
  };
  const to = (email.to ?? leadEmailFromRun(run, step)).trim();
  if (!resendConfigured(env)) {
    return {
      ok: true,
      artifacts: {
        sendBlocked: true,
        outboundExecuted: false,
        draftOnly: true,
      },
    };
  }
  const allowed = recipientDomainAllowed(to, env);
  if (!allowed.ok) return { ok: false, error: allowed.error };

  const sent = await sendLiveProposalEmail(
    {
      runId: run.id,
      stepId: step.stepId,
      to,
      subject: email.subject?.trim() || `${leadFromRun(run).company} proposal`,
      text: email.body ?? "",
    },
    env,
  );
  if (!sent.ok) return { ok: false, error: sent.error };
  return {
    ok: true,
    artifacts: {
      sendBlocked: false,
      outboundExecuted: true,
      draftOnly: false,
      providerMessageId: sent.providerMessageId,
      sentAt: sent.sentAt,
    },
  };
}

async function executeLiveInvoice(
  run: StoredRun,
  step: StoredStep,
  env: FactoryEnv,
): Promise<
  | { ok: true; waitingProof: boolean; artifacts: Record<string, unknown> }
  | { ok: false; error: string }
> {
  const lead = leadFromRun(run);
  const payload = (step.artifacts?.payload ?? {}) as {
    invoice?: { customer_email?: string; lines?: Array<{ amount_cents?: number }> };
  };
  const to = (payload.invoice?.customer_email ?? lead.contactEmail).trim();
  if (!stripeConfigured(env)) {
    return {
      ok: true,
      waitingProof: false,
      artifacts: {
        chargeBlocked: true,
        outboundExecuted: false,
        draftOnly: true,
      },
    };
  }
  const allowed = recipientDomainAllowed(to, env);
  if (!allowed.ok) return { ok: false, error: allowed.error };

  const amountCents =
    payload.invoice?.lines?.[0]?.amount_cents ??
    Math.round(lead.budgetUsd * 100);
  const created = await createLiveStripeInvoice(
    {
      runId: run.id,
      stepId: step.stepId,
      bayId: run.bayId,
      funnelId: run.funnelId,
      tenantId: run.tenantId,
      customerEmail: to,
      customerName: lead.company,
      description: `${lead.need} — 90-day pilot`,
      amountCents,
      currency: "usd",
    },
    env,
  );
  if (!created.ok) return { ok: false, error: created.error };
  return {
    ok: true,
    waitingProof: true,
    artifacts: {
      chargeBlocked: false,
      outboundExecuted: true,
      draftOnly: false,
      stripeCustomerId: created.stripeCustomerId,
      stripeInvoiceId: created.stripeInvoiceId,
      hostedInvoiceUrl: created.hostedInvoiceUrl,
      paymentLinkUrl: created.paymentLinkUrl,
    },
  };
}

export async function cancelFactoryRun(
  store: FactoryStore,
  runId: string,
): Promise<{ ok: true; run: FactoryRun } | ControlPlaneError> {
  const run = await store.getRun(runId);
  if (!run) return { ok: false, status: 404, error: "Run not found" };
  if (["completed", "cancelled", "failed"].includes(run.status)) {
    return { ok: false, status: 409, error: `Run is ${run.status}` };
  }

  const steps = await store.listSteps(runId);
  for (const step of steps) {
    if (
      ["queued", "running", "waiting_approval", "waiting_proof", "draft"].includes(
        step.status,
      )
    ) {
      await store.upsertStep({
        ...step,
        status: "cancelled",
        updatedAt: nowIso(),
      });
    }
  }
  const cancelled = await store.updateRun(runId, {
    status: "cancelled",
    updatedAt: nowIso(),
  });
  return { ok: true, run: toFactoryRun(cancelled) };
}

export async function getFactoryStatePayload(opts: {
  store: FactoryStore | null;
  operator: boolean;
  env?: FactoryEnv;
}) {
  const env = opts.env ?? process.env;
  const mode = factoryMode(env);
  const cap = dailySpendCapCents(env);

  if (!opts.store) {
    return {
      mode,
      configured: false,
      sandboxPlayable: true,
      cashCents: 0,
      lifetimeRevenueCents: 0,
      openRuns: [],
      pendingApprovals: [],
      recentProofs: [],
      dailySpendCents: 0,
      dailySpendCapCents: cap,
    };
  }

  if (!opts.operator) {
    return {
      mode,
      configured: true,
      sandboxPlayable: true,
      cashCents: 0,
      lifetimeRevenueCents: 0,
      openRuns: [],
      pendingApprovals: [],
      recentProofs: [],
      dailySpendCents: 0,
      dailySpendCapCents: cap,
    };
  }

  const openRuns = await opts.store.listOpenRuns(20);
  const pendingApprovals = [];
  for (const run of openRuns) {
    const approvals = await opts.store.listApprovals(run.id);
    for (const approval of approvals) {
      if (approval.decision == null) pendingApprovals.push(approval);
    }
  }
  const dailySpendCents = await opts.store.dailySpendCents(
    DEFAULT_TENANT_ID,
    utcDayStartIso(),
  );

  let recentProofs: unknown[] = [];
  const sql = createFactorySql(env);
  if (sql) {
    try {
      recentProofs = await listRecentProofs(sql, 12);
    } catch {
      recentProofs = [];
    }
  }

  return {
    mode,
    configured: true,
    sandboxPlayable: true,
    cashCents: 0,
    lifetimeRevenueCents: 0,
    openRuns: openRuns.map(toFactoryRun),
    pendingApprovals,
    recentProofs,
    dailySpendCents,
    dailySpendCapCents: cap,
  };
}

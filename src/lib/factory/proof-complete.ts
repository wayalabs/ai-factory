import type { FactoryStore, StoredRun } from "./store";

function nowIso() {
  return new Date().toISOString();
}

export async function completeWaitingProofRun(
  store: FactoryStore,
  opts: {
    runId: string;
    proofEventId: string;
    commerceKey: string | null;
    amountCents: number | null;
    currency: string | null;
  },
): Promise<StoredRun | null> {
  const run = await store.getRun(opts.runId);
  if (!run) return null;
  if (run.status === "completed") return run;
  if (run.status !== "waiting_proof") return run;

  const steps = await store.listSteps(run.id);
  for (const step of steps) {
    if (step.status === "waiting_proof" || step.stepId === "invoice-draft") {
      await store.upsertStep({
        ...step,
        status: "succeeded",
        artifacts: {
          ...(step.artifacts ?? {}),
          proofEventId: opts.proofEventId,
          commerceKey: opts.commerceKey,
          amountCents: opts.amountCents,
          currency: opts.currency,
          proofVerifiedAt: nowIso(),
        },
        error: null,
        updatedAt: nowIso(),
      });
    }
  }

  return store.updateRun(run.id, {
    status: "completed",
    stepIndex: steps.length,
    proofEventId: opts.proofEventId,
    updatedAt: nowIso(),
  });
}

import { randomUUID } from "node:crypto";
import {
  linkCommerceAliases,
  shouldBookCredit,
  type CommerceKeyHints,
} from "./commerce-key";
import { completeWaitingProofRun } from "./proof-complete";
import type { FactorySql } from "./db";
import type { FactoryStore } from "./store";
import type { HookIngestResponse, ProofKind, WebhookProvider } from "./types-live";

export type IngestProofInput = {
  provider: WebhookProvider;
  eventId: string;
  kind: ProofKind;
  hints: CommerceKeyHints;
  amountCents: number | null;
  currency: string | null;
  runId: string | null;
  bayId: string | null;
  raw: unknown;
};

const BOOKABLE_KINDS = new Set<ProofKind>(["payment_captured", "order_paid"]);

/**
 * Persist webhook + alias link. Phase 3 books a ledger credit for verified
 * payment proofs and auto-completes a matching waiting_proof run.
 * `(provider, eventId)` and `commerce_key` uniqueness keep replays from
 * double-crediting.
 */
export async function ingestProofEvent(
  store: FactoryStore,
  input: IngestProofInput,
): Promise<HookIngestResponse> {
  const existing = await store.findProofEvent(input.provider, input.eventId);
  if (existing) {
    const credit = existing.commerceKey
      ? await store.findCreditByCommerceKey("wayalabs", existing.commerceKey)
      : null;
    if (input.runId) {
      await completeWaitingProofRun(store, {
        runId: input.runId,
        proofEventId: existing.id,
        commerceKey: existing.commerceKey,
        amountCents: existing.amountCents,
        currency: existing.currency,
      });
    }
    return {
      accepted: true,
      duplicate: true,
      evidenceOnly: true,
      proofEventId: existing.id,
      ledgerEntryId: credit?.id ?? null,
    };
  }

  const commerceKey = await linkCommerceAliases(
    input.hints,
    {
      findCanonical: (alias) => store.findCanonicalAlias(alias),
    },
    {
      link: (canonical, aliases) => store.linkAliases(canonical, aliases),
    },
  );

  const proof = await store.insertProofEvent({
    id: randomUUID(),
    provider: input.provider,
    eventId: input.eventId,
    kind: input.kind,
    commerceKey,
    amountCents: input.amountCents,
    currency: input.currency,
    runId: input.runId,
    bayId: input.bayId,
    raw: input.raw,
    receivedAt: new Date().toISOString(),
  });

  let ledgerEntryId: string | null = null;
  let evidenceOnly = true;

  if (BOOKABLE_KINDS.has(input.kind) && commerceKey) {
    const existingCredit = await store.findCreditByCommerceKey(
      "wayalabs",
      commerceKey,
    );
    const book = shouldBookCredit({
      commerceKey,
      existingCreditKeys: existingCredit
        ? new Set([commerceKey])
        : new Set(),
    });
    if (book && typeof input.amountCents === "number") {
      const credit = await store.insertLedgerCredit({
        id: randomUUID(),
        tenantId: "wayalabs",
        bayId: input.bayId,
        runId: input.runId,
        amountCents: input.amountCents,
        currency: (input.currency ?? "usd").toLowerCase(),
        entryKind: "credit",
        commerceKey,
        refundId: null,
        sourceEventId: proof.id,
        createdAt: new Date().toISOString(),
      });
      ledgerEntryId = credit.id;
      evidenceOnly = credit.id !== proof.id && existingCredit != null;
      if (!existingCredit) evidenceOnly = false;
    } else if (existingCredit) {
      ledgerEntryId = existingCredit.id;
      evidenceOnly = true;
    }
  }

  if (
    input.runId &&
    BOOKABLE_KINDS.has(input.kind)
  ) {
    await completeWaitingProofRun(store, {
      runId: input.runId,
      proofEventId: proof.id,
      commerceKey,
      amountCents: input.amountCents,
      currency: input.currency,
    });
  }

  return {
    accepted: true,
    duplicate: false,
    evidenceOnly,
    proofEventId: proof.id,
    ledgerEntryId,
  };
}

export async function listRecentProofs(sql: FactorySql, limit = 12) {
  const rows = await sql`
    SELECT
      id, provider, event_id, kind, commerce_key, amount_cents, currency,
      run_id, bay_id, received_at
    FROM factory_webhook_events
    ORDER BY received_at DESC
    LIMIT ${limit}
  `;
  return rows.map((row) => ({
    id: String(row.id),
    provider: String(row.provider),
    eventId: String(row.event_id),
    kind: String(row.kind),
    commerceKey: row.commerce_key == null ? null : String(row.commerce_key),
    amountCents:
      typeof row.amount_cents === "number" ? row.amount_cents : null,
    currency: row.currency == null ? null : String(row.currency),
    runId: row.run_id == null ? null : String(row.run_id),
    bayId: row.bay_id == null ? null : String(row.bay_id),
    receivedAt:
      row.received_at instanceof Date
        ? row.received_at.toISOString()
        : String(row.received_at),
  }));
}

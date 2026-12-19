import { createFactorySql, type FactorySql } from "./db";
import type { FactoryEnv } from "./mode";
import type { FactoryMode, RunStatus, StepJobStatus } from "./types-live";

export type StoredRun = {
  id: string;
  tenantId: string;
  bayId: string;
  funnelId: string;
  mode: FactoryMode;
  status: RunStatus;
  stepIndex: number;
  idempotencyKey: string | null;
  input: Record<string, unknown>;
  proofEventId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type StoredStep = {
  id: string;
  runId: string;
  stepId: string;
  stepIndex: number;
  bayId: string;
  agentId: string;
  role: string;
  mode: FactoryMode;
  toolsAllowed: string[];
  input: Record<string, unknown>;
  status: StepJobStatus;
  artifacts: Record<string, unknown> | null;
  error: string | null;
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
};

export type StoredApproval = {
  id: string;
  runId: string;
  stepId: string;
  decision: "approve" | "reject" | null;
  actor: string | null;
  note: string | null;
  createdAt: string;
  decidedAt: string | null;
};

export type StoredSpend = {
  id: string;
  tenantId: string;
  runId: string | null;
  stepId: string | null;
  kind: string;
  amountCents: number;
  provider: string | null;
  createdAt: string;
};

export type StoredProofEvent = {
  id: string;
  provider: string;
  eventId: string;
  kind: string;
  commerceKey: string | null;
  amountCents: number | null;
  currency: string | null;
  runId: string | null;
  bayId: string | null;
  raw: unknown;
  receivedAt: string;
};

export type StoredLedgerEntry = {
  id: string;
  tenantId: string;
  bayId: string | null;
  runId: string | null;
  amountCents: number;
  currency: string;
  entryKind: "credit" | "reversal" | "fee" | "opex";
  commerceKey: string | null;
  refundId: string | null;
  sourceEventId: string | null;
  createdAt: string;
};

export type FactoryStore = {
  findRunByIdempotency: (
    tenantId: string,
    key: string,
  ) => Promise<StoredRun | null>;
  insertRun: (run: StoredRun) => Promise<StoredRun>;
  getRun: (id: string) => Promise<StoredRun | null>;
  updateRun: (
    id: string,
    patch: Partial<
      Pick<
        StoredRun,
        "status" | "stepIndex" | "updatedAt" | "input" | "proofEventId"
      >
    >,
  ) => Promise<StoredRun>;
  listOpenRuns: (limit?: number) => Promise<StoredRun[]>;
  listSteps: (runId: string) => Promise<StoredStep[]>;
  getStep: (runId: string, stepId: string) => Promise<StoredStep | null>;
  getStepByIdempotency: (key: string) => Promise<StoredStep | null>;
  upsertStep: (step: StoredStep) => Promise<StoredStep>;
  listApprovals: (runId: string) => Promise<StoredApproval[]>;
  insertApproval: (approval: StoredApproval) => Promise<StoredApproval>;
  updateApproval: (
    id: string,
    patch: Partial<Pick<StoredApproval, "decision" | "actor" | "note" | "decidedAt">>,
  ) => Promise<StoredApproval>;
  insertSpend: (row: StoredSpend) => Promise<void>;
  dailySpendCents: (tenantId: string, dayStartIso: string) => Promise<number>;
  findProofEvent: (
    provider: string,
    eventId: string,
  ) => Promise<StoredProofEvent | null>;
  insertProofEvent: (row: StoredProofEvent) => Promise<StoredProofEvent>;
  findCanonicalAlias: (alias: string) => Promise<string | null>;
  linkAliases: (canonical: string, aliases: readonly string[]) => Promise<void>;
  findCreditByCommerceKey: (
    tenantId: string,
    commerceKey: string,
  ) => Promise<StoredLedgerEntry | null>;
  insertLedgerCredit: (row: StoredLedgerEntry) => Promise<StoredLedgerEntry>;
};

function asIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value ?? "");
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      return [];
    }
  }
  return [];
}

function mapRun(row: Record<string, unknown>): StoredRun {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    bayId: String(row.bay_id),
    funnelId: String(row.funnel_id),
    mode: String(row.mode) as FactoryMode,
    status: String(row.status) as RunStatus,
    stepIndex: Number(row.step_index ?? 0),
    idempotencyKey:
      row.idempotency_key == null ? null : String(row.idempotency_key),
    input: asRecord(row.input),
    proofEventId:
      row.proof_event_id == null ? null : String(row.proof_event_id),
    createdAt: asIso(row.created_at),
    updatedAt: asIso(row.updated_at),
  };
}

function mapProof(row: Record<string, unknown>): StoredProofEvent {
  return {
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
    raw: row.raw ?? {},
    receivedAt: asIso(row.received_at),
  };
}

function mapLedger(row: Record<string, unknown>): StoredLedgerEntry {
  const kind = String(row.entry_kind);
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    bayId: row.bay_id == null ? null : String(row.bay_id),
    runId: row.run_id == null ? null : String(row.run_id),
    amountCents: Number(row.amount_cents ?? 0),
    currency: String(row.currency ?? "usd"),
    entryKind:
      kind === "reversal" || kind === "fee" || kind === "opex" ? kind : "credit",
    commerceKey: row.commerce_key == null ? null : String(row.commerce_key),
    refundId: row.refund_id == null ? null : String(row.refund_id),
    sourceEventId:
      row.source_event_id == null ? null : String(row.source_event_id),
    createdAt: asIso(row.created_at),
  };
}

function mapStep(row: Record<string, unknown>): StoredStep {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    stepId: String(row.step_id),
    stepIndex: Number(row.step_index ?? 0),
    bayId: String(row.bay_id),
    agentId: String(row.agent_id),
    role: String(row.role),
    mode: String(row.mode) as FactoryMode,
    toolsAllowed: asStringArray(row.tools_allowed),
    input: asRecord(row.input),
    status: String(row.status) as StepJobStatus,
    artifacts: row.artifacts == null ? null : asRecord(row.artifacts),
    error: row.error == null ? null : String(row.error),
    idempotencyKey: String(row.idempotency_key),
    createdAt: asIso(row.created_at),
    updatedAt: asIso(row.updated_at),
  };
}

function mapApproval(row: Record<string, unknown>): StoredApproval {
  const decision = row.decision == null ? null : String(row.decision);
  return {
    id: String(row.id),
    runId: String(row.run_id),
    stepId: String(row.step_id),
    decision:
      decision === "approve" || decision === "reject" ? decision : null,
    actor: row.actor == null ? null : String(row.actor),
    note: row.note == null ? null : String(row.note),
    createdAt: asIso(row.created_at),
    decidedAt: row.decided_at == null ? null : asIso(row.decided_at),
  };
}

export function createSqlFactoryStore(sql: FactorySql): FactoryStore {
  return {
    async findRunByIdempotency(tenantId, key) {
      const rows = await sql`
        SELECT * FROM factory_runs
        WHERE tenant_id = ${tenantId} AND idempotency_key = ${key}
        LIMIT 1
      `;
      return rows[0] ? mapRun(rows[0]) : null;
    },
    async insertRun(run) {
      const rows = await sql`
        INSERT INTO factory_runs (
          id, tenant_id, bay_id, funnel_id, mode, status, step_index,
          idempotency_key, input, proof_event_id, created_at, updated_at
        ) VALUES (
          ${run.id}::uuid, ${run.tenantId}, ${run.bayId}, ${run.funnelId},
          ${run.mode}, ${run.status}, ${run.stepIndex}, ${run.idempotencyKey},
          ${JSON.stringify(run.input)}::jsonb, ${run.proofEventId}::uuid,
          ${run.createdAt}::timestamptz, ${run.updatedAt}::timestamptz
        )
        RETURNING *
      `;
      return mapRun(rows[0]!);
    },
    async getRun(id) {
      const rows = await sql`
        SELECT * FROM factory_runs WHERE id = ${id}::uuid LIMIT 1
      `;
      return rows[0] ? mapRun(rows[0]) : null;
    },
    async updateRun(id, patch) {
      const current = await this.getRun(id);
      if (!current) throw new Error("Run not found");
      const next = { ...current, ...patch, updatedAt: patch.updatedAt ?? new Date().toISOString() };
      const rows = await sql`
        UPDATE factory_runs SET
          status = ${next.status},
          step_index = ${next.stepIndex},
          input = ${JSON.stringify(next.input)}::jsonb,
          proof_event_id = ${next.proofEventId}::uuid,
          updated_at = ${next.updatedAt}::timestamptz
        WHERE id = ${id}::uuid
        RETURNING *
      `;
      return mapRun(rows[0]!);
    },
    async listOpenRuns(limit = 20) {
      const rows = await sql`
        SELECT * FROM factory_runs
        WHERE status IN ('pending', 'active', 'waiting_approval', 'waiting_proof')
        ORDER BY updated_at DESC
        LIMIT ${limit}
      `;
      return rows.map(mapRun);
    },
    async listSteps(runId) {
      const rows = await sql`
        SELECT * FROM factory_run_steps
        WHERE run_id = ${runId}::uuid
        ORDER BY step_index ASC
      `;
      return rows.map(mapStep);
    },
    async getStep(runId, stepId) {
      const rows = await sql`
        SELECT * FROM factory_run_steps
        WHERE run_id = ${runId}::uuid AND step_id = ${stepId}
        LIMIT 1
      `;
      return rows[0] ? mapStep(rows[0]) : null;
    },
    async getStepByIdempotency(key) {
      const rows = await sql`
        SELECT * FROM factory_run_steps
        WHERE idempotency_key = ${key}
        LIMIT 1
      `;
      return rows[0] ? mapStep(rows[0]) : null;
    },
    async upsertStep(step) {
      const rows = await sql`
        INSERT INTO factory_run_steps (
          id, run_id, step_id, step_index, bay_id, agent_id, role, mode,
          tools_allowed, input, status, artifacts, error, idempotency_key,
          created_at, updated_at
        ) VALUES (
          ${step.id}::uuid, ${step.runId}::uuid, ${step.stepId}, ${step.stepIndex},
          ${step.bayId}, ${step.agentId}, ${step.role}, ${step.mode},
          ${JSON.stringify(step.toolsAllowed)}::jsonb,
          ${JSON.stringify(step.input)}::jsonb, ${step.status},
          ${step.artifacts ? JSON.stringify(step.artifacts) : null}::jsonb,
          ${step.error}, ${step.idempotencyKey},
          ${step.createdAt}::timestamptz, ${step.updatedAt}::timestamptz
        )
        ON CONFLICT (run_id, step_id) DO UPDATE SET
          status = EXCLUDED.status,
          artifacts = EXCLUDED.artifacts,
          error = EXCLUDED.error,
          input = EXCLUDED.input,
          updated_at = EXCLUDED.updated_at
        RETURNING *
      `;
      return mapStep(rows[0]!);
    },
    async listApprovals(runId) {
      const rows = await sql`
        SELECT * FROM factory_approvals
        WHERE run_id = ${runId}::uuid
        ORDER BY created_at ASC
      `;
      return rows.map(mapApproval);
    },
    async insertApproval(approval) {
      const rows = await sql`
        INSERT INTO factory_approvals (
          id, run_id, step_id, decision, actor, note, created_at, decided_at
        ) VALUES (
          ${approval.id}::uuid, ${approval.runId}::uuid, ${approval.stepId},
          ${approval.decision}, ${approval.actor}, ${approval.note},
          ${approval.createdAt}::timestamptz,
          ${approval.decidedAt}::timestamptz
        )
        RETURNING *
      `;
      return mapApproval(rows[0]!);
    },
    async updateApproval(id, patch) {
      const rows = await sql`
        UPDATE factory_approvals SET
          decision = COALESCE(${patch.decision ?? null}, decision),
          actor = COALESCE(${patch.actor ?? null}, actor),
          note = COALESCE(${patch.note ?? null}, note),
          decided_at = COALESCE(${patch.decidedAt ?? null}::timestamptz, decided_at)
        WHERE id = ${id}::uuid
        RETURNING *
      `;
      return mapApproval(rows[0]!);
    },
    async insertSpend(row) {
      await sql`
        INSERT INTO factory_spend_logs (
          id, tenant_id, run_id, step_id, kind, amount_cents, provider, created_at
        ) VALUES (
          ${row.id}::uuid, ${row.tenantId},
          ${row.runId}::uuid, ${row.stepId}, ${row.kind},
          ${row.amountCents}, ${row.provider}, ${row.createdAt}::timestamptz
        )
      `;
    },
    async dailySpendCents(tenantId, dayStartIso) {
      const rows = await sql`
        SELECT COALESCE(SUM(amount_cents), 0) AS total
        FROM factory_spend_logs
        WHERE tenant_id = ${tenantId}
          AND created_at >= ${dayStartIso}::timestamptz
      `;
      return Number(rows[0]?.total ?? 0);
    },
    async findProofEvent(provider, eventId) {
      const rows = await sql`
        SELECT * FROM factory_webhook_events
        WHERE provider = ${provider} AND event_id = ${eventId}
        LIMIT 1
      `;
      return rows[0] ? mapProof(rows[0]) : null;
    },
    async insertProofEvent(row) {
      const rows = await sql`
        INSERT INTO factory_webhook_events (
          id, provider, event_id, kind, commerce_key, amount_cents, currency,
          run_id, bay_id, raw, received_at
        ) VALUES (
          ${row.id}::uuid, ${row.provider}, ${row.eventId}, ${row.kind},
          ${row.commerceKey}, ${row.amountCents}, ${row.currency},
          ${row.runId}, ${row.bayId}, ${JSON.stringify(row.raw)}::jsonb,
          ${row.receivedAt}::timestamptz
        )
        RETURNING *
      `;
      return mapProof(rows[0]!);
    },
    async findCanonicalAlias(alias) {
      const rows = await sql`
        SELECT canonical FROM factory_commerce_aliases
        WHERE alias = ${alias}
        LIMIT 1
      `;
      const canonical = rows[0]?.canonical;
      return typeof canonical === "string" ? canonical : null;
    },
    async linkAliases(canonical, aliases) {
      for (const alias of aliases) {
        await sql`
          INSERT INTO factory_commerce_aliases (alias, canonical)
          VALUES (${alias}, ${canonical})
          ON CONFLICT (alias) DO UPDATE SET canonical = EXCLUDED.canonical
        `;
      }
    },
    async findCreditByCommerceKey(tenantId, commerceKey) {
      const rows = await sql`
        SELECT * FROM factory_ledger_entries
        WHERE tenant_id = ${tenantId}
          AND commerce_key = ${commerceKey}
          AND entry_kind = 'credit'
        LIMIT 1
      `;
      return rows[0] ? mapLedger(rows[0]) : null;
    },
    async insertLedgerCredit(row) {
      const rows = await sql`
        INSERT INTO factory_ledger_entries (
          id, tenant_id, bay_id, run_id, amount_cents, currency, entry_kind,
          commerce_key, refund_id, source_event_id, created_at
        ) VALUES (
          ${row.id}::uuid, ${row.tenantId}, ${row.bayId}, ${row.runId},
          ${row.amountCents}, ${row.currency}, ${row.entryKind},
          ${row.commerceKey}, ${row.refundId}, ${row.sourceEventId}::uuid,
          ${row.createdAt}::timestamptz
        )
        RETURNING *
      `;
      return mapLedger(rows[0]!);
    },
  };
}

export function createMemoryFactoryStore(): FactoryStore {
  const runs = new Map<string, StoredRun>();
  const steps = new Map<string, StoredStep>();
  const approvals = new Map<string, StoredApproval>();
  const spend: StoredSpend[] = [];
  const proofs = new Map<string, StoredProofEvent>();
  const aliases = new Map<string, string>();
  const ledger: StoredLedgerEntry[] = [];

  const clone = <T>(value: T): T => structuredClone(value);

  return {
    async findRunByIdempotency(tenantId, key) {
      for (const run of runs.values()) {
        if (run.tenantId === tenantId && run.idempotencyKey === key) {
          return clone(run);
        }
      }
      return null;
    },
    async insertRun(run) {
      runs.set(run.id, clone(run));
      return clone(run);
    },
    async getRun(id) {
      const run = runs.get(id);
      return run ? clone(run) : null;
    },
    async updateRun(id, patch) {
      const current = runs.get(id);
      if (!current) throw new Error("Run not found");
      const next = {
        ...current,
        ...patch,
        updatedAt: patch.updatedAt ?? new Date().toISOString(),
      };
      runs.set(id, next);
      return clone(next);
    },
    async listOpenRuns(limit = 20) {
      return [...runs.values()]
        .filter((run) =>
          ["pending", "active", "waiting_approval", "waiting_proof"].includes(
            run.status,
          ),
        )
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, limit)
        .map(clone);
    },
    async listSteps(runId) {
      return [...steps.values()]
        .filter((step) => step.runId === runId)
        .sort((a, b) => a.stepIndex - b.stepIndex)
        .map(clone);
    },
    async getStep(runId, stepId) {
      for (const step of steps.values()) {
        if (step.runId === runId && step.stepId === stepId) return clone(step);
      }
      return null;
    },
    async getStepByIdempotency(key) {
      for (const step of steps.values()) {
        if (step.idempotencyKey === key) return clone(step);
      }
      return null;
    },
    async upsertStep(step) {
      steps.set(`${step.runId}:${step.stepId}`, clone(step));
      return clone(step);
    },
    async listApprovals(runId) {
      return [...approvals.values()]
        .filter((row) => row.runId === runId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map(clone);
    },
    async insertApproval(approval) {
      approvals.set(approval.id, clone(approval));
      return clone(approval);
    },
    async updateApproval(id, patch) {
      const current = approvals.get(id);
      if (!current) throw new Error("Approval not found");
      const next = { ...current, ...patch };
      approvals.set(id, next);
      return clone(next);
    },
    async insertSpend(row) {
      spend.push(clone(row));
    },
    async dailySpendCents(tenantId, dayStartIso) {
      return spend
        .filter(
          (row) => row.tenantId === tenantId && row.createdAt >= dayStartIso,
        )
        .reduce((sum, row) => sum + row.amountCents, 0);
    },
    async findProofEvent(provider, eventId) {
      const row = proofs.get(`${provider}:${eventId}`);
      return row ? clone(row) : null;
    },
    async insertProofEvent(row) {
      proofs.set(`${row.provider}:${row.eventId}`, clone(row));
      return clone(row);
    },
    async findCanonicalAlias(alias) {
      return aliases.get(alias) ?? null;
    },
    async linkAliases(canonical, aliasList) {
      for (const alias of aliasList) aliases.set(alias, canonical);
      aliases.set(canonical, canonical);
    },
    async findCreditByCommerceKey(tenantId, commerceKey) {
      const row = ledger.find(
        (entry) =>
          entry.tenantId === tenantId &&
          entry.commerceKey === commerceKey &&
          entry.entryKind === "credit",
      );
      return row ? clone(row) : null;
    },
    async insertLedgerCredit(row) {
      const existing = row.commerceKey
        ? ledger.find(
            (entry) =>
              entry.tenantId === row.tenantId &&
              entry.commerceKey === row.commerceKey &&
              entry.entryKind === "credit",
          )
        : undefined;
      if (existing) return clone(existing);
      ledger.push(clone(row));
      return clone(row);
    },
  };
}

let testStore: FactoryStore | null = null;
let memorySingleton: FactoryStore | null = null;

export function setFactoryStoreForTests(store: FactoryStore | null) {
  testStore = store;
}

export function getFactoryStore(
  env: FactoryEnv = process.env,
): FactoryStore | null {
  if (testStore) return testStore;
  const sql = createFactorySql(env);
  if (sql) return createSqlFactoryStore(sql);
  // Local/dev only: opt-in process memory when Neon is not configured.
  if ((env.FACTORY_MEMORY_STORE ?? "").trim() === "1") {
    memorySingleton ??= createMemoryFactoryStore();
    return memorySingleton;
  }
  return null;
}

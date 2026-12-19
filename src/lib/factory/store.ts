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
      Pick<StoredRun, "status" | "stepIndex" | "updatedAt" | "input">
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
    createdAt: asIso(row.created_at),
    updatedAt: asIso(row.updated_at),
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
          idempotency_key, input, created_at, updated_at
        ) VALUES (
          ${run.id}::uuid, ${run.tenantId}, ${run.bayId}, ${run.funnelId},
          ${run.mode}, ${run.status}, ${run.stepIndex}, ${run.idempotencyKey},
          ${JSON.stringify(run.input)}::jsonb, ${run.createdAt}::timestamptz,
          ${run.updatedAt}::timestamptz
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
  };
}

export function createMemoryFactoryStore(): FactoryStore {
  const runs = new Map<string, StoredRun>();
  const steps = new Map<string, StoredStep>();
  const approvals = new Map<string, StoredApproval>();
  const spend: StoredSpend[] = [];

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

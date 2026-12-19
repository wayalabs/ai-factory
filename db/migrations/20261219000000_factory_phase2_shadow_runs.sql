-- AI Factory Phase 2 — shadow run steps, human approvals, spend logs.
-- Compatible with Phase 1 tables: factory_runs, factory_webhook_events,
-- factory_ledger_entries, factory_commerce_aliases.
-- Re-run safe (IF NOT EXISTS / ADD COLUMN IF NOT EXISTS).

-- Ensure Phase 1 run table exists when this file is applied on a fresh database.
create table if not exists public.factory_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null default 'wayalabs',
  bay_id text not null,
  funnel_id text not null,
  mode text not null default 'sandbox',
  status text not null default 'pending',
  step_index integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.factory_runs
  add column if not exists idempotency_key text;

alter table public.factory_runs
  add column if not exists input jsonb not null default '{}'::jsonb;

create unique index if not exists factory_runs_tenant_idempotency_uidx
  on public.factory_runs (tenant_id, idempotency_key)
  where idempotency_key is not null;

create table if not exists public.factory_run_steps (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.factory_runs (id) on delete cascade,
  step_id text not null,
  step_index integer not null,
  bay_id text not null,
  agent_id text not null,
  role text not null,
  mode text not null,
  tools_allowed jsonb not null default '[]'::jsonb,
  input jsonb not null default '{}'::jsonb,
  status text not null default 'queued',
  artifacts jsonb,
  error text,
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint factory_run_steps_run_step unique (run_id, step_id),
  constraint factory_run_steps_idempotency unique (idempotency_key)
);

create index if not exists factory_run_steps_run_idx
  on public.factory_run_steps (run_id, step_index);

create table if not exists public.factory_approvals (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.factory_runs (id) on delete cascade,
  step_id text not null,
  decision text,
  actor text,
  note text,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

create index if not exists factory_approvals_run_idx
  on public.factory_approvals (run_id, created_at);

create unique index if not exists factory_approvals_pending_uidx
  on public.factory_approvals (run_id, step_id)
  where decision is null;

create table if not exists public.factory_spend_logs (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null default 'wayalabs',
  run_id uuid references public.factory_runs (id) on delete set null,
  step_id text,
  kind text not null,
  amount_cents integer not null,
  provider text,
  created_at timestamptz not null default now()
);

create index if not exists factory_spend_logs_tenant_created_idx
  on public.factory_spend_logs (tenant_id, created_at desc);

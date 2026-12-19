-- AI Factory Phase 3 — live connector proof linkage + least-privilege grants.
-- Re-run safe (IF NOT EXISTS / ADD COLUMN IF NOT EXISTS / conditional GRANTs).
-- Compatible with Phase 1 webhook/ledger tables and Phase 2 durable runs.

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

alter table public.factory_runs
  add column if not exists proof_event_id uuid;

create index if not exists factory_runs_proof_event_idx
  on public.factory_runs (proof_event_id)
  where proof_event_id is not null;

create index if not exists factory_runs_waiting_proof_idx
  on public.factory_runs (status, updated_at desc)
  where status = 'waiting_proof';

-- Fresh environments: grant the app role only when it exists so local/dev
-- databases without wayalabs_app still apply cleanly.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'wayalabs_app') then
    grant select, insert, update on table public.factory_runs to wayalabs_app;
    grant select, insert, update on table public.factory_ledger_entries to wayalabs_app;
    grant select, insert, update on table public.factory_run_steps to wayalabs_app;
    grant select, insert, update on table public.factory_approvals to wayalabs_app;
    grant select, insert on table public.factory_spend_logs to wayalabs_app;
    grant select, insert on table public.factory_webhook_events to wayalabs_app;
    grant select, insert, update on table public.factory_commerce_aliases to wayalabs_app;
  end if;
end $$;

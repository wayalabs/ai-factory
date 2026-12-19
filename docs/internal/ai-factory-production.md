# AI Factory → production bots

Internal plan. Replaces mock tick agents with real bots, webhooks, and connectors while keeping the Factory floor as the control UI.

**Status:** Phase 3 live B2B connectors  
**App:** [wayalabs/ai-factory](https://github.com/wayalabs/ai-factory) · Vercel project `ai-factory`  
**DB:** Neon project `wayalabs` (`quiet-cherry-92183008`)

This copy lives in the standalone Factory repo so README links resolve. The original planning note was authored in the wayalabs.com monorepo.

---

## North star

1. Launch a funnel → durable **Run**
2. Route each step to a role-bound **shadow bot**
3. Bots draft artifacts only (email, proposal, invoice/payment-link)
4. Human approval gates block send / charge
5. Live mode executes Resend/Stripe only after operator approval; webhooks book verified payment proofs

Sandbox ticks stay available for unauthenticated visitors.

---

## Modes

| Mode | Behavior |
|---|---|
| `sandbox` | Client-side floor. Durable shadow/live runs refused. |
| `shadow` | Server drafts + `waiting_approval`. Zero outbound sends/charges. |
| `live` | Approval-gated Resend send + Stripe invoice. Run waits in `waiting_proof` until a verified payment webhook. |

---

## Phase 2 control plane

- `GET /api/factory/state` — Neon truth for operators; sandbox-safe empty runs for visitors
- `POST /api/factory/runs` — create B2B or Flash Drop durable run
- `GET /api/factory/runs/:id` — run + step timeline + approvals
- `POST /api/factory/runs/:id/approve` — approve/reject a waiting draft
- `POST /api/factory/runs/:id/cancel`
- `POST /api/factory/leads` — B2B lead intake (`FACTORY_ADMIN_KEY` or `FACTORY_LEAD_INTAKE_KEY`)

Auth: `FACTORY_ADMIN_KEY` via `Authorization: Bearer` or `x-factory-admin-key`. `CRON_SECRET` is accepted the same way. Lead intake also accepts `FACTORY_LEAD_INTAKE_KEY` via Bearer or `x-factory-intake-key`.

Primary B2B funnel: `ms-hub-b2b-proposal` (HUB Lead-to-Proposal).  
Commerce shadow template: `ms-nc-flash` (Flash Drop).

Migrations: `db/migrations/`.

---

## Phased delivery

| Phase | Status |
|---|---|
| 0 Contract freeze | Done |
| 1 Neon + Stripe persist + Proof rail | Done |
| 2 Shadow bots (draft-only + approvals) | Done |
| 3 Live B2B connectors, lead intake, proof auto-completion | This slice |
| 4 FORGE / HUB live rails | Planned |
| 5 Multi-tenant productize | Planned |

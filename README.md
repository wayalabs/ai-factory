<p align="center">
  <img src="docs/snapshots/01-command-floor.jpg" alt="AI Factory Command Floor — cash, lifetime, bays, and crew HUD" width="920" />
</p>

<h1 align="center">AI Factory</h1>

<p align="center">
  <strong>Wayalabs · Command Floor</strong><br />
  Spin up bays, deploy your crew, clear production runs, and rack up cash.
</p>

<p align="center">
  <a href="https://ai-factory-pink.vercel.app"><strong>Live demo</strong></a>
  ·
  <a href="docs/internal/ai-factory-production.md">Production plan</a>
  ·
  <a href="openapi/factory-v0.yaml">OpenAPI</a>
</p>

<p align="center">
  <img alt="Status" src="https://img.shields.io/badge/status-prototype-39ff14?style=flat-square" />
  <img alt="Phase" src="https://img.shields.io/badge/phase-3%20live%20connectors-00e5ff?style=flat-square" />
  <img alt="Next.js" src="https://img.shields.io/badge/Next.js-16-black?style=flat-square&logo=next.js" />
  <img alt="React" src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white" />
  <img alt="Tailwind" src="https://img.shields.io/badge/Tailwind-4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white" />
  <img alt="Neon" src="https://img.shields.io/badge/Neon-Postgres-00E599?style=flat-square&logo=neon&logoColor=black" />
  <img alt="Vitest" src="https://img.shields.io/badge/Vitest-4-6E9F18?style=flat-square&logo=vitest&logoColor=white" />
  <img alt="License" src="https://img.shields.io/badge/license-Proprietary-ff2bd6?style=flat-square" />
</p>

---

## North star

1. **Assemble agent teams** per bay (named roles, unlocks, levels)
2. **Run real-world income funnels** (intake → work → review → collect)
3. **Book income** — cash + lifetime revenue is the score; XP only powers the crew

Sandbox ticks simulate USD for visitors. Phase 2 adds durable **shadow bots** for B2B lead-to-proposal drafts with human approval gates. Phase 3 adds real lead intake plus approval-gated Resend/Stripe execution; cash books only from verified Stripe receipts.

---

## Snapshots

| Command floor | Income bays |
|---|---|
| ![Command floor HUD](docs/snapshots/01-command-floor.jpg) | ![CART · FORGE · HUB bay cards](docs/snapshots/02-income-bays.jpg) |

| Proof rail | Room crew |
|---|---|
| ![Proof rail · Stripe webhook receipts](docs/snapshots/03-proof-rail.jpg) | ![Room crew · Neon Cart agents](docs/snapshots/04-room-crew.jpg) |

| Income funnels | Orchestrator log |
|---|---|
| ![Income funnel launch board](docs/snapshots/05-income-funnels.jpg) | ![Orchestrator route · mission · bonus log](docs/snapshots/06-orchestrator-log.jpg) |

---

## Architecture

```mermaid
flowchart TB
  subgraph Floor["Command Floor UI"]
    HUD["Cash · Lifetime · CMD · Streak"]
    Bays["CART · FORGE · HUB"]
    Crew["Room Crew agents"]
    Funnels["Income Funnels board"]
    Proof["Proof rail"]
    Ops["Operator run panel"]
    Log["Orchestrator log"]
  end

  subgraph Engine["Client session engine"]
    Session["createSession · tick · AUTO"]
    Blockers["getFunnelBlockers"]
    Persist["localStorage v4"]
  end

  subgraph Live["Phase 1+ live path"]
    Stripe["POST /api/hooks/stripe"]
    Control["POST /api/factory/runs"]
    Leads["POST /api/factory/leads"]
    Resend["Resend live send"]
    StripeInv["Stripe invoice"]
    Neon[("Neon Postgres\nwayalabs")]
    Aliases["commerce_aliases"]
    Events["factory_webhook_events"]
    Ledger["factory_ledger_entries"]
    Steps["factory_run_steps"]
  end

  Funnels -->|Launch| Session
  Session --> Crew
  Session --> Bays
  Session --> HUD
  Session --> Log
  Session --> Persist
  Blockers --> Funnels
  Stripe --> Aliases --> Neon
  Stripe --> Events --> Neon
  Stripe --> Ledger --> Neon
  Neon --> Proof
  Ops --> Control --> Steps --> Neon
  Ops --> Leads --> Steps
  Control -->|live approve| Resend
  Control -->|live approve| StripeInv
  Neon --> Ops
```

| Layer | Role |
|---|---|
| **Floor** | Neon ops HUD — bays, crew, funnels, proof rail, operator panel, terminal log |
| **Engine** | Per-tab `createSession`; deterministic progress; unlock gating |
| **Shadow bots** | Durable runs, draft-only workers, human approval gates |
| **Live connectors** | Approval-gated Resend email + Stripe invoice; `waiting_proof` until payment |
| **Webhooks** | Stripe signature verify → alias link → persist → ledger credit → complete `waiting_proof` runs |
| **Neon** | CRM + Factory tables (`DATABASE_URL`, pooled) |

Full production roadmap: [`docs/internal/ai-factory-production.md`](docs/internal/ai-factory-production.md).

---

## Income bays

| Bay | Factory | Job | Unlock |
|---|---|---|---|
| **CART** | Neon Cart | Commerce — list, convert, fulfill, support | Start |
| **FORGE** | Forge Line | Fulfillment — procure, produce, QC, ship | Start |
| **HUB** | Signal Hub | Demand — capture, route, book, invoice | ~$1,600 lifetime / CMD 3 |

### Room crew (Neon Cart)

| Agent | Role | Example work |
|---|---|---|
| Stockwire | inventory | Audit hot SKUs |
| Checkout Pulse | sales | Merchandising + price pulse |
| Campaign Ghost | marketing | Abandoned-cart win-back |
| Reply Drone | support | VIP triage · objections (bay L2) |

Forge and Hub crews follow the same pattern (ops, quality, procurement, logistics, sales).

---

## Game loop

1. Launch an **Income Funnel** (e.g. Flash Drop · $420 · +55 XP)
2. Orchestrator **routes** each step to a room-crew agent
3. **Tick** advances work (`AUTO ON`; faster while funnels are live)
4. Clear funnel → **cash** + bay revenue + XP → unlock agents / command
5. **Streak** + parallel-bay bonuses stack payouts
6. Working agents burn **opex** — keep lines converting

Progress saves to `localStorage` (`wayalabs-ai-factory-v4`).

### Hotkeys

| Key | Action |
|---|---|
| `T` | Manual tick |
| `A` | Toggle AUTO |
| `1`–`3` | Select bay |
| `Shift+R` | Reset run |

---

## Stack

| Layer | Choice |
|---|---|
| Framework | Next.js 16 (App Router, Turbopack) |
| UI | React 19 · Tailwind CSS 4 · Orbitron / Share Tech Mono |
| Engine | TypeScript session orchestrator · Vitest |
| Persistence | `localStorage` (sandbox) · Neon Postgres (proofs, runs, approvals) |
| Webhooks | Stripe HMAC verify · commerce-key alias graph |
| Shadow bots | Draft-only B2B workers · human approval · daily spend cap |
| Deploy | Vercel project `ai-factory` · `FACTORY_MODE=sandbox` |

```
ai-factory/
├── openapi/factory-v0.yaml          # Control plane + hooks contract
├── db/migrations/                   # Phase 1 + Phase 2 Neon SQL
├── docs/snapshots/                  # Floor screenshots
├── src/
│   ├── app/api/
│   │   ├── factory/                 # State, runs, leads, proofs; guarded legacy POST
│   │   └── hooks/stripe/            # Webhook ingress + proof booking
│   ├── components/
│   │   ├── Dashboard.tsx            # Command floor
│   │   ├── ProofRail.tsx
│   │   └── OperatorRunPanel.tsx     # Shadow run + approval UI
│   └── lib/
│       ├── engine/                  # Sandbox game loop
│       └── factory/                 # Auth, store, workers, connectors, ingest
└── LICENSE                          # Proprietary
```

---

## Run

```bash
npm install
npm run dev
```

```bash
npm test
npm run typecheck
npm run build
```

### Environment

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | Phase 1+ | Neon pooled URL (already on Vercel) |
| `FACTORY_MEMORY_STORE` | local only | Set `1` to run shadow APIs without Neon (never on Vercel) |
| `FACTORY_MODE` | optional | `sandbox` (default) · `shadow` · `live` |
| `FACTORY_ADMIN_KEY` | operator APIs | `Authorization: Bearer` or `x-factory-admin-key` |
| `FACTORY_LEAD_INTAKE_KEY` | optional | Alternate secret for `POST /api/factory/leads` (`Bearer` or `x-factory-intake-key`) |
| `CRON_SECRET` | optional | Accepted as operator-equivalent for scheduled workers |
| `FACTORY_DAILY_SPEND_CAP_CENTS` | optional | Default `5000`. Kill-switch when daily spend meets/exceeds cap |
| `OPENAI_API_KEY` / `GROQ_API_KEY` | optional | LLM drafts; deterministic B2B fallback when unset |
| `STRIPE_WEBHOOK_SECRET` | for Stripe | Point endpoint at `/api/hooks/stripe` |
| `STRIPE_SECRET_KEY` | live invoices | Used only after operator approves `invoice-draft` in `live` |
| `RESEND_API_KEY` | live email | Used only after operator approves `proposal-email` in `live` |
| `FACTORY_FROM_EMAIL` | live email | Verified Resend from-address |
| `FACTORY_LIVE_ALLOWLIST_DOMAINS` | optional | Comma-separated recipient domains, e.g. `wayalabs.com` |

See [`.env.example`](./.env.example). Sandbox play works with no env — each browser tab runs its own session. Apply `db/migrations/` against Neon before shadow runs.

### Phase 2 B2B shadow workflow

1. Set `FACTORY_MODE=shadow` and `FACTORY_ADMIN_KEY`.
2. Unlock the floor **Operator run & approval** panel with the admin key.
3. Launch **HUB — B2B Lead-to-Proposal** (`ms-hub-b2b-proposal`): CRM/lead brief → proposal email draft → Stripe invoice/payment-link draft.
4. The run pauses at `waiting_approval` before any send or charge.
5. Approve or reject from the floor. Approval records actor/note/timestamp and still does **not** send or charge in Phase 2.

Flash Drop (`ms-nc-flash`) is supported as a commerce shadow template with the same gates.

### Phase 3 live B2B execution

1. Apply `db/migrations/20261219120000_factory_phase3_live_connectors.sql`.
2. Keep `FACTORY_MODE=shadow` until Resend/Stripe keys and allowlist domains are ready. `sandbox` and `shadow` never call Resend or Stripe write APIs.
3. `POST /api/factory/leads` with a real B2B payload (`company`, `contactName`, `contactEmail`, `need`, `budgetUsd`) or enter those fields on the Floor Operator Panel.
4. Set `FACTORY_MODE=live`, `RESEND_API_KEY`, `FACTORY_FROM_EMAIL`, and `STRIPE_SECRET_KEY`. Optionally set `FACTORY_LIVE_ALLOWLIST_DOMAINS`.
5. Approving `proposal-email` sends via Resend (`Idempotency-Key: <runId>:proposal-email:send_email`). Approving `invoice-draft` creates/sends a Stripe invoice and moves the run to `waiting_proof`.
6. A verified `invoice.paid` (or `payment_intent.succeeded` / `checkout.session.completed`) webhook with `metadata.run_id` credits `factory_ledger_entries` once and completes the run.

---

## APIs

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/factory/proofs` | Recent webhook receipts for the Proof rail |
| `POST` | `/api/hooks/stripe` | Verify + persist Stripe events, book credits, complete `waiting_proof` runs |
| `GET` | `/api/factory` | Read-only seed snapshot (UI uses client session) |
| `POST` | `/api/factory` | Retired process-wide mutation; operator auth required, then `410` |
| `GET` | `/api/factory/state` | Server truth for operators; sandbox-safe payload for visitors |
| `POST` | `/api/factory/leads` | Validate a B2B lead and launch `ms-hub-b2b-proposal` |
| `POST` | `/api/factory/runs` | Create a durable B2B or Flash Drop run (auth, mode, spend, idempotency) |
| `GET` | `/api/factory/runs/[id]` | Run + ordered steps + approvals |
| `POST` | `/api/factory/runs/[id]/approve` | Approve or reject a `waiting_approval` draft |
| `POST` | `/api/factory/runs/[id]/cancel` | Cancel an active run |

Contracts: [`openapi/factory-v0.yaml`](./openapi/factory-v0.yaml) · types in [`src/lib/factory/`](./src/lib/factory/).

---

## Roadmap

| Phase | Status |
|---|---|
| **0** Contract freeze (types + OpenAPI) | Done |
| **1** Neon + Stripe persist + Proof rail | Done |
| **2** Shadow bots (draft-only + approvals) | Done |
| **3** Live B2B connectors, lead intake, proof auto-completion | This slice |
| **4** FORGE / HUB live rails | Planned |
| **5** Multi-tenant productize | Planned |

---

## License

**Proprietary — All Rights Reserved.** See [`LICENSE`](./LICENSE).

© 2026 [Wayalabs](https://wayalabs.com). Not open source. Contact `admin@wayalabs.com` for licensing.

This package lives under `prototypes/ai-factory` until promoted to a standalone `0xwaya/ai-factory` repository. It is **not** wired into the main wayalabs.com Next app.

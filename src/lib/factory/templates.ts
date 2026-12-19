import type { AgentRole } from "../engine/types";
import type { FactoryMode } from "./types-live";

export type FunnelStepTemplate = {
  stepId: string;
  title: string;
  agentId: string;
  role: AgentRole;
  toolsAllowed: string[];
  /** Consequential drafts pause here until a human approves. */
  requiresApproval: boolean;
  verb: string;
};

export type FunnelTemplate = {
  funnelId: string;
  bayId: string;
  title: string;
  brief: string;
  kind: "b2b" | "commerce";
  steps: FunnelStepTemplate[];
};

export const B2B_LEAD_TO_PROPOSAL_ID = "ms-hub-b2b-proposal";
export const FLASH_DROP_ID = "ms-nc-flash";

export const FUNNEL_TEMPLATES: FunnelTemplate[] = [
  {
    funnelId: B2B_LEAD_TO_PROPOSAL_ID,
    bayId: "fx-signal-hub",
    title: "HUB — B2B Lead-to-Proposal",
    brief:
      "CRM/lead brief → tailored B2B outreach/proposal email draft → Stripe invoice/payment-link draft. Pauses at waiting_approval before any send or charge.",
    kind: "b2b",
    steps: [
      {
        stepId: "lead-brief",
        title: "CRM / lead brief",
        agentId: "ag-sh-ops",
        role: "ops",
        toolsAllowed: ["crm.read_lead", "draft.lead_brief"],
        requiresApproval: false,
        verb: "draft.lead_brief",
      },
      {
        stepId: "proposal-email",
        title: "B2B outreach / proposal email draft",
        agentId: "ag-sh-sales",
        role: "sales",
        toolsAllowed: ["draft.email", "draft.proposal"],
        requiresApproval: true,
        verb: "draft.proposal",
      },
      {
        stepId: "invoice-draft",
        title: "Stripe invoice / payment-link draft",
        agentId: "ag-sh-sales",
        role: "sales",
        toolsAllowed: ["draft.invoice", "draft.payment_link"],
        requiresApproval: true,
        verb: "draft.invoice",
      },
    ],
  },
  {
    funnelId: FLASH_DROP_ID,
    bayId: "fx-neon-cart",
    title: "CART — Flash Drop",
    brief:
      "Inventory audit → offer draft → checkout/payment-link draft. Shadow mode stops at waiting_approval with zero outbound sends or charges.",
    kind: "commerce",
    steps: [
      {
        stepId: "sku-audit",
        title: "Intake: audit hot SKUs",
        agentId: "ag-nc-inv",
        role: "inventory",
        toolsAllowed: ["catalog.audit", "draft.sku_pulse"],
        requiresApproval: false,
        verb: "draft.sku_pulse",
      },
      {
        stepId: "offer-draft",
        title: "Offer: merchandising + price pulse",
        agentId: "ag-nc-mkt",
        role: "marketing",
        toolsAllowed: ["draft.offer", "draft.email"],
        requiresApproval: true,
        verb: "draft.offer",
      },
      {
        stepId: "checkout-draft",
        title: "Convert: payment-link draft",
        agentId: "ag-nc-sales",
        role: "sales",
        toolsAllowed: ["draft.payment_link"],
        requiresApproval: true,
        verb: "draft.payment_link",
      },
    ],
  },
];

export function getFunnelTemplate(funnelId: string): FunnelTemplate | null {
  return FUNNEL_TEMPLATES.find((t) => t.funnelId === funnelId) ?? null;
}

export function stepIdempotencyKey(
  runId: string,
  stepId: string,
  verb: string,
): string {
  return `${runId}:${stepId}:${verb}`;
}

export const OUTBOUND_TOOLS = [
  "email.send",
  "stripe.charge",
  "stripe.invoice.send",
  "stripe.payment_link.create",
  "shopify.discount.publish",
] as const;

export function assertToolAllowed(
  toolsAllowed: string[],
  tool: string,
  mode: FactoryMode,
): { ok: true } | { ok: false; error: string } {
  if (!toolsAllowed.includes(tool)) {
    return { ok: false, error: `Tool ACL denied: ${tool}` };
  }
  if (
    (mode === "shadow" || mode === "sandbox") &&
    (OUTBOUND_TOOLS as readonly string[]).includes(tool)
  ) {
    return {
      ok: false,
      error: `FACTORY_MODE=${mode} blocks outbound tool ${tool}`,
    };
  }
  if ((OUTBOUND_TOOLS as readonly string[]).includes(tool)) {
    return {
      ok: false,
      error: `Phase 2 keeps ${tool} gated; live side effects ship in Phase 3.`,
    };
  }
  return { ok: true };
}

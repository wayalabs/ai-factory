import { generateStructuredDraft } from "./llm";
import {
  assertToolAllowed,
  type FunnelStepTemplate,
  type FunnelTemplate,
} from "./templates";
import type { FactoryEnv } from "./mode";
import type { FactoryMode, StepJobResult } from "./types-live";

export type LeadBriefInput = {
  company?: string;
  contactName?: string;
  contactEmail?: string;
  need?: string;
  budgetUsd?: number;
  notes?: string;
};

export type WorkerContext = {
  runId: string;
  mode: FactoryMode;
  template: FunnelTemplate;
  step: FunnelStepTemplate;
  input: Record<string, unknown>;
  priorArtifacts: Record<string, Record<string, unknown>>;
  env?: FactoryEnv;
};

const DEFAULT_LEAD: Required<LeadBriefInput> = {
  company: "Northwind Analytics",
  contactName: "Priya Shah",
  contactEmail: "priya.shah@northwind.example",
  need: "AI operations retainer for demand routing and invoice follow-up",
  budgetUsd: 12000,
  notes: "Inbound from wayalabs.com contact form. Wants a 90-day pilot.",
};

function leadFrom(input: Record<string, unknown>): Required<LeadBriefInput> {
  const provided =
    input.lead && typeof input.lead === "object" && !Array.isArray(input.lead)
      ? (input.lead as LeadBriefInput)
      : null;
  const lead = (provided ?? input) as LeadBriefInput;
  return {
    company: lead.company?.trim() || DEFAULT_LEAD.company,
    contactName: lead.contactName?.trim() || DEFAULT_LEAD.contactName,
    contactEmail: lead.contactEmail?.trim() || DEFAULT_LEAD.contactEmail,
    need: lead.need?.trim() || DEFAULT_LEAD.need,
    budgetUsd:
      typeof lead.budgetUsd === "number" && lead.budgetUsd > 0
        ? lead.budgetUsd
        : DEFAULT_LEAD.budgetUsd,
    notes:
      typeof lead.notes === "string"
        ? lead.notes.trim()
        : provided
          ? ""
          : DEFAULT_LEAD.notes,
  };
}

function denyIfNeeded(
  ctx: WorkerContext,
  tool: string,
): StepJobResult | null {
  const acl = assertToolAllowed(ctx.step.toolsAllowed, tool, ctx.mode);
  if (!acl.ok) return { status: "failed", error: acl.error };
  return null;
}

async function draftLeadBrief(ctx: WorkerContext): Promise<StepJobResult> {
  const denied =
    denyIfNeeded(ctx, "crm.read_lead") ?? denyIfNeeded(ctx, "draft.lead_brief");
  if (denied) return denied;
  const lead = leadFrom(ctx.input);
  const generated = await generateStructuredDraft(
    {
      system:
        "You draft internal B2B lead briefs as JSON. Never send email or create charges.",
      prompt: `Draft a lead brief for ${lead.company}. Contact ${lead.contactName} <${lead.contactEmail}>. Need: ${lead.need}. Budget USD: ${lead.budgetUsd}. Notes: ${lead.notes}. Return JSON with keys company, contactName, contactEmail, need, budgetUsd, qualification, risks, recommendedOffer.`,
      fallback: {
        company: lead.company,
        contactName: lead.contactName,
        contactEmail: lead.contactEmail,
        need: lead.need,
        budgetUsd: lead.budgetUsd,
        qualification: "B2B inbound — budget and need confirmed for a pilot.",
        risks: ["Procurement cycle unknown", "Security review likely"],
        recommendedOffer: `90-day AI Factory pilot for ${lead.company} at $${lead.budgetUsd.toLocaleString("en-US")}.`,
        notes: lead.notes,
      },
    },
    ctx.env,
  );
  return {
    status: "succeeded",
    artifacts: {
      kind: "lead_brief",
      draftOnly: true,
      llmProvider: generated.provider,
      costCents: generated.costCents,
      brief: generated.output,
    },
  };
}

async function draftProposalEmail(ctx: WorkerContext): Promise<StepJobResult> {
  const denied =
    denyIfNeeded(ctx, "draft.email") ?? denyIfNeeded(ctx, "draft.proposal");
  if (denied) return denied;
  const lead = leadFrom(ctx.input);
  const brief = ctx.priorArtifacts["lead-brief"]?.brief ?? lead;
  const generated = await generateStructuredDraft(
    {
      system:
        "You draft B2B proposal emails as JSON. Do not send. Include subject, to, body, proposalSummary.",
      prompt: `Write a tailored B2B outreach/proposal email for ${lead.company} (${lead.contactName}). Need: ${lead.need}. Budget: $${lead.budgetUsd}. Brief: ${JSON.stringify(brief)}. Return JSON only.`,
      fallback: {
        to: lead.contactEmail,
        from: "operators@wayalabs.example",
        subject: `${lead.company} × Wayalabs — ${lead.need}`,
        body: [
          `Hi ${lead.contactName},`,
          "",
          `Thanks for the note on ${lead.need}. Wayalabs can stand up a 90-day pilot that routes demand, drafts proposals, and prepares invoice/payment-link packets for your operators to approve.`,
          "",
          `Proposed commercial: $${lead.budgetUsd.toLocaleString("en-US")} for the pilot, billed via Stripe invoice after you confirm scope.`,
          "",
          "This message is a draft only — nothing has been sent.",
          "",
          "— Wayalabs Signal Hub",
        ].join("\n"),
        proposalSummary: `Pilot proposal for ${lead.company}: ${lead.need}.`,
      },
    },
    ctx.env,
  );
  return {
    status: "waiting_approval",
    artifacts: {
      kind: "proposal_email",
      draftOnly: true,
      sendBlocked: true,
      llmProvider: generated.provider,
      costCents: generated.costCents,
      email: generated.output,
    },
  };
}

async function draftInvoice(ctx: WorkerContext): Promise<StepJobResult> {
  const denied =
    denyIfNeeded(ctx, "draft.invoice") ??
    denyIfNeeded(ctx, "draft.payment_link");
  if (denied) return denied;
  const lead = leadFrom(ctx.input);
  const amountCents = Math.round(lead.budgetUsd * 100);
  const generated = await generateStructuredDraft(
    {
      system:
        "You draft Stripe invoice and payment-link payloads as JSON. Never create a live charge.",
      prompt: `Draft a Stripe invoice/payment-link payload for ${lead.company}, amountCents=${amountCents}, currency=usd, description=${lead.need}. Return JSON with invoice and paymentLink objects.`,
      fallback: {
        invoice: {
          object: "invoice_draft",
          customer_email: lead.contactEmail,
          customer_name: lead.company,
          currency: "usd",
          collection_method: "send_invoice",
          auto_advance: false,
          lines: [
            {
              description: `${lead.need} — 90-day pilot`,
              amount_cents: amountCents,
              quantity: 1,
            },
          ],
          metadata: { run_id: ctx.runId, funnel: ctx.template.funnelId },
        },
        paymentLink: {
          object: "payment_link_draft",
          currency: "usd",
          amount_cents: amountCents,
          description: `${lead.company} pilot`,
          metadata: { run_id: ctx.runId },
        },
        chargeBlocked: true,
      },
    },
    ctx.env,
  );
  return {
    status: "waiting_approval",
    artifacts: {
      kind: "invoice_draft",
      draftOnly: true,
      chargeBlocked: true,
      llmProvider: generated.provider,
      costCents: generated.costCents,
      payload: generated.output,
    },
  };
}

async function draftSkuAudit(ctx: WorkerContext): Promise<StepJobResult> {
  const denied =
    denyIfNeeded(ctx, "catalog.audit") ?? denyIfNeeded(ctx, "draft.sku_pulse");
  if (denied) return denied;
  return {
    status: "succeeded",
    artifacts: {
      kind: "sku_audit",
      draftOnly: true,
      hotSkus: [
        { sku: "NC-TEE-01", onHand: 18, burnRate: "high" },
        { sku: "NC-HOOD-04", onHand: 7, burnRate: "high" },
      ],
      note: "Shadow audit — no catalog writes.",
    },
  };
}

async function draftOffer(ctx: WorkerContext): Promise<StepJobResult> {
  const denied =
    denyIfNeeded(ctx, "draft.offer") ?? denyIfNeeded(ctx, "draft.email");
  if (denied) return denied;
  const generated = await generateStructuredDraft(
    {
      system: "You draft commerce offer copy as JSON. Do not publish or send.",
      prompt:
        "Draft a Flash Drop offer for Neon Cart hot SKUs NC-TEE-01 and NC-HOOD-04. Return JSON with headline, discountPercent, email.",
      fallback: {
        headline: "Flash Drop — 18% off tonight only",
        discountPercent: 18,
        email: {
          subject: "Neon Cart Flash Drop is live (draft)",
          body: "Hot SKUs restocked. Draft offer only — nothing published.",
        },
      },
    },
    ctx.env,
  );
  return {
    status: "waiting_approval",
    artifacts: {
      kind: "offer_draft",
      draftOnly: true,
      publishBlocked: true,
      llmProvider: generated.provider,
      costCents: generated.costCents,
      offer: generated.output,
    },
  };
}

async function draftCheckoutLink(ctx: WorkerContext): Promise<StepJobResult> {
  const denied = denyIfNeeded(ctx, "draft.payment_link");
  if (denied) return denied;
  return {
    status: "waiting_approval",
    artifacts: {
      kind: "payment_link_draft",
      draftOnly: true,
      chargeBlocked: true,
      payload: {
        object: "payment_link_draft",
        currency: "usd",
        amount_cents: 42000,
        description: "Flash Drop checkout (draft)",
        metadata: { run_id: ctx.runId, funnel: ctx.template.funnelId },
      },
    },
  };
}

export async function executeShadowStep(
  ctx: WorkerContext,
): Promise<StepJobResult> {
  // Drafting stays side-effect free in every mode. Live Resend/Stripe writes
  // run only after an operator approve in the control plane.
  switch (ctx.step.stepId) {
    case "lead-brief":
      return draftLeadBrief(ctx);
    case "proposal-email":
      return draftProposalEmail(ctx);
    case "invoice-draft":
      return draftInvoice(ctx);
    case "sku-audit":
      return draftSkuAudit(ctx);
    case "offer-draft":
      return draftOffer(ctx);
    case "checkout-draft":
      return draftCheckoutLink(ctx);
    default:
      return { status: "failed", error: `Unknown step ${ctx.step.stepId}` };
  }
}

export function artifactCostCents(
  artifacts: Record<string, unknown> | undefined,
): number {
  const value = artifacts?.costCents;
  return typeof value === "number" && value > 0 ? value : 0;
}

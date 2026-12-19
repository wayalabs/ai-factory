export type B2BLeadInput = {
  company: string;
  contactName: string;
  contactEmail: string;
  need: string;
  budgetUsd: number;
  notes?: string;
  source?: string;
  idempotencyKey?: string;
};

export type LeadValidationResult =
  | { ok: true; lead: B2BLeadInput }
  | { ok: false; error: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function asTrimmed(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asBudget(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function normalizeB2BLead(body: unknown): LeadValidationResult {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Lead payload must be a JSON object." };
  }
  const raw = body as Record<string, unknown>;
  const company = asTrimmed(raw.company);
  const contactName = asTrimmed(raw.contactName);
  const contactEmail = asTrimmed(raw.contactEmail).toLowerCase();
  const need = asTrimmed(raw.need);
  const budgetUsd = asBudget(raw.budgetUsd);
  const notes = asTrimmed(raw.notes);
  const source = asTrimmed(raw.source);
  const idempotencyKey = asTrimmed(raw.idempotencyKey);

  if (!company) return { ok: false, error: "company is required." };
  if (!contactName) return { ok: false, error: "contactName is required." };
  if (!contactEmail || !EMAIL_RE.test(contactEmail)) {
    return { ok: false, error: "contactEmail must be a valid email address." };
  }
  if (!need) return { ok: false, error: "need is required." };
  if (budgetUsd == null || budgetUsd <= 0) {
    return { ok: false, error: "budgetUsd must be a positive number." };
  }

  return {
    ok: true,
    lead: {
      company,
      contactName,
      contactEmail,
      need,
      budgetUsd,
      ...(notes ? { notes } : {}),
      ...(source ? { source } : {}),
      ...(idempotencyKey ? { idempotencyKey } : {}),
    },
  };
}

export function leadToRunInput(lead: B2BLeadInput): Record<string, unknown> {
  return {
    lead: {
      company: lead.company,
      contactName: lead.contactName,
      contactEmail: lead.contactEmail,
      need: lead.need,
      budgetUsd: lead.budgetUsd,
      notes: lead.notes ?? "",
      source: lead.source ?? "lead-intake",
    },
  };
}

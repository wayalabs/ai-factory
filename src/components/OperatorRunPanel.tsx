"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

const STORAGE_KEY = "wayalabs-factory-operator-key";
const B2B_FUNNEL = "ms-hub-b2b-proposal";
const FLASH_FUNNEL = "ms-nc-flash";

type StepRow = {
  stepId: string;
  title?: string;
  status: string;
  role: string;
  artifacts: Record<string, unknown> | null;
  error: string | null;
};

type ApprovalRow = {
  id: string;
  stepId: string;
  decision: "approve" | "reject" | null;
  actor: string | null;
  note: string | null;
  decidedAt: string | null;
};

type RunDetail = {
  id: string;
  funnelId: string;
  bayId: string;
  mode: string;
  status: string;
  stepIndex: number;
  steps: StepRow[];
  approvals: ApprovalRow[];
};

type FactoryState = {
  mode: string;
  configured: boolean;
  sandboxPlayable: boolean;
  openRuns: Array<{
    id: string;
    funnelId: string;
    status: string;
    mode: string;
    createdAt?: string;
  }>;
  pendingApprovals: ApprovalRow[];
  dailySpendCents: number;
  dailySpendCapCents: number;
  error?: string;
};

function shortId(id: string) {
  return id.slice(0, 8);
}

function artifactPreview(artifacts: Record<string, unknown> | null): string | null {
  if (!artifacts) return null;
  const email = artifacts.email as { subject?: string; body?: string } | undefined;
  if (email?.subject) {
    return `${email.subject}\n\n${email.body ?? ""}`.trim();
  }
  if (typeof artifacts.hostedInvoiceUrl === "string") {
    return `Stripe invoice · ${artifacts.stripeInvoiceId ?? "created"} · ${artifacts.hostedInvoiceUrl}`;
  }
  const payload = artifacts.payload as
    | { invoice?: { customer_name?: string; lines?: Array<{ amount_cents?: number }> } }
    | undefined;
  if (payload?.invoice) {
    const cents = payload.invoice.lines?.[0]?.amount_cents;
    return `Invoice draft · ${payload.invoice.customer_name ?? "customer"}${
      typeof cents === "number" ? ` · $${(cents / 100).toLocaleString("en-US")}` : ""
    } · ${artifacts.chargeBlocked === false ? "invoice issued" : "charge blocked"}`;
  }
  const brief = artifacts.brief as { company?: string; recommendedOffer?: string } | undefined;
  if (brief?.company) {
    return `${brief.company}${brief.recommendedOffer ? ` — ${brief.recommendedOffer}` : ""}`;
  }
  return null;
}

function authHeaders(key: string): HeadersInit {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${key}`,
  };
}

export default function OperatorRunPanel() {
  const [adminKey, setAdminKey] = useState("");
  const [draftKey, setDraftKey] = useState("");
  const [state, setState] = useState<FactoryState | null>(null);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [company, setCompany] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [need, setNeed] = useState("");
  const [budgetUsd, setBudgetUsd] = useState("");
  const detailId = detail?.id ?? null;

  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(STORAGE_KEY);
      if (!saved) return;
      // sessionStorage is unavailable during SSR; hydrate the operator key after mount.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDraftKey(saved);
      void fetch("/api/factory/state", {
        cache: "no-store",
        headers: { Authorization: `Bearer ${saved}` },
      }).then(async (res) => {
        if (!res.ok) {
          window.sessionStorage.removeItem(STORAGE_KEY);
          return;
        }
        setAdminKey(saved);
      });
    } catch {
      // ignore
    }
  }, []);

  const loadState = useCallback(async (key: string) => {
    const headers: HeadersInit = key ? { Authorization: `Bearer ${key}` } : {};
    const res = await fetch("/api/factory/state", { cache: "no-store", headers });
    const json = (await res.json()) as FactoryState;
    setState(json);
    return json;
  }, []);

  const loadRun = useCallback(async (key: string, runId: string) => {
    const res = await fetch(`/api/factory/runs/${runId}`, {
      cache: "no-store",
      headers: authHeaders(key),
    });
    const json = (await res.json()) as RunDetail & { error?: string };
    if (!res.ok) throw new Error(json.error ?? "Failed to load run");
    setDetail(json);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      try {
        const json = await loadState(adminKey);
        if (cancelled) return;
        if (adminKey && detailId) {
          await loadRun(adminKey, detailId);
        } else if (adminKey && json.openRuns[0] && !detailId) {
          await loadRun(adminKey, json.openRuns[0].id);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "State load failed");
        }
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 12_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [adminKey, detailId, loadRun, loadState]);

  const pending = useMemo(
    () => detail?.approvals.find((row) => row.decision == null) ?? null,
    [detail],
  );

  const unlock = async () => {
    const next = draftKey.trim();
    setError(null);
    if (!next) {
      setAdminKey("");
      try {
        window.sessionStorage.removeItem(STORAGE_KEY);
      } catch {
        // ignore
      }
      return;
    }
    try {
      const res = await fetch("/api/factory/state", {
        cache: "no-store",
        headers: { Authorization: `Bearer ${next}` },
      });
      const json = (await res.json()) as FactoryState & { error?: string };
      if (!res.ok) {
        setAdminKey("");
        setError(json.error ?? "Invalid operator credentials.");
        return;
      }
      setAdminKey(next);
      setState(json);
      try {
        window.sessionStorage.setItem(STORAGE_KEY, next);
      } catch {
        // ignore
      }
    } catch (err) {
      setAdminKey("");
      setError(err instanceof Error ? err.message : "Unlock failed");
    }
  };

  const launch = async (funnelId: string) => {
    if (!adminKey) {
      setError("Enter the operator key to launch a run.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const lead =
        funnelId === B2B_FUNNEL
          ? {
              company: company.trim() || undefined,
              contactName: contactName.trim() || undefined,
              contactEmail: contactEmail.trim() || undefined,
              need: need.trim() || undefined,
              budgetUsd: budgetUsd.trim()
                ? Number(budgetUsd)
                : undefined,
            }
          : undefined;
      const mode =
        state?.mode === "live"
          ? "live"
          : state?.mode === "sandbox"
            ? "sandbox"
            : "shadow";
      const res = await fetch("/api/factory/runs", {
        method: "POST",
        headers: {
          ...authHeaders(adminKey),
          "Idempotency-Key": `${funnelId}:${Date.now()}`,
        },
        body: JSON.stringify({
          funnelId,
          mode,
          ...(lead ? { lead } : {}),
        }),
      });
      const json = (await res.json()) as { run?: { id: string }; error?: string };
      if (!res.ok || !json.run) throw new Error(json.error ?? "Launch failed");
      await loadRun(adminKey, json.run.id);
      await loadState(adminKey);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Launch failed");
    } finally {
      setBusy(false);
    }
  };

  const decide = async (decision: "approve" | "reject") => {
    if (!adminKey || !detail || !pending) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/factory/runs/${detail.id}/approve`, {
        method: "POST",
        headers: authHeaders(adminKey),
        body: JSON.stringify({
          stepId: pending.stepId,
          decision,
          note: note.trim() || undefined,
        }),
      });
      const json = (await res.json()) as RunDetail & { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Decision failed");
      setDetail(json);
      setNote("");
      await loadState(adminKey);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Decision failed");
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (!adminKey || !detail) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/factory/runs/${detail.id}/cancel`, {
        method: "POST",
        headers: authHeaders(adminKey),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Cancel failed");
      await loadRun(adminKey, detail.id);
      await loadState(adminKey);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cancel failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel p-4">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-[10px] tracking-[0.3em] text-[var(--muted)] uppercase">
            {state?.mode === "live" ? "Live connectors" : "Shadow bots"}
          </p>
          <h2 className="font-[family-name:var(--font-orbitron)] text-sm text-[var(--amber)]">
            Operator run & approval
          </h2>
        </div>
        <span className="text-[10px] tracking-wider text-[var(--muted)] uppercase">
          mode · {state?.mode ?? "…"}
          {state?.configured ? "" : " · db offline"}
          {typeof state?.dailySpendCapCents === "number"
            ? ` · spend ${state.dailySpendCents}/${state.dailySpendCapCents}¢`
            : ""}
        </span>
      </div>

      <p className="mb-3 text-xs text-[var(--muted)]">
        Visitors keep the sandbox floor. Operators unlock durable B2B runs:
        lead brief → proposal draft → invoice draft. Sandbox and shadow stay
        draft-only. Live mode sends via Resend and issues a Stripe invoice only
        after an explicit approve.
      </p>

      <div className="mb-3 flex flex-wrap gap-2">
        <input
          type="password"
          value={draftKey}
          onChange={(e) => setDraftKey(e.target.value)}
          placeholder="FACTORY_ADMIN_KEY"
          className="min-w-[12rem] flex-1 border border-[var(--line)] bg-black/30 px-3 py-1.5 text-xs text-[var(--fg)]"
          autoComplete="off"
        />
        <button
          type="button"
          onClick={() => void unlock()}
          className="border border-[var(--cyan)]/50 px-3 py-1.5 text-xs tracking-wider text-[var(--cyan)] uppercase hover:bg-white/5"
        >
          {adminKey ? "Update key" : "Unlock"}
        </button>
      </div>

      {adminKey ? (
        <>
        <div className="mb-3 grid gap-2 sm:grid-cols-2">
          <label className="grid gap-1 text-[10px] tracking-wider text-[var(--muted)] uppercase">
            Company
            <input
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="Northwind Analytics"
              className="border border-[var(--line)] bg-black/30 px-3 py-1.5 text-xs text-[var(--fg)] normal-case tracking-normal"
            />
          </label>
          <label className="grid gap-1 text-[10px] tracking-wider text-[var(--muted)] uppercase">
            Contact name
            <input
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              placeholder="Priya Shah"
              className="border border-[var(--line)] bg-black/30 px-3 py-1.5 text-xs text-[var(--fg)] normal-case tracking-normal"
            />
          </label>
          <label className="grid gap-1 text-[10px] tracking-wider text-[var(--muted)] uppercase">
            Contact email
            <input
              value={contactEmail}
              onChange={(e) => setContactEmail(e.target.value)}
              placeholder="priya.shah@northwind.example"
              className="border border-[var(--line)] bg-black/30 px-3 py-1.5 text-xs text-[var(--fg)] normal-case tracking-normal"
            />
          </label>
          <label className="grid gap-1 text-[10px] tracking-wider text-[var(--muted)] uppercase">
            Budget USD
            <input
              value={budgetUsd}
              onChange={(e) => setBudgetUsd(e.target.value)}
              placeholder="12000"
              inputMode="decimal"
              className="border border-[var(--line)] bg-black/30 px-3 py-1.5 text-xs text-[var(--fg)] normal-case tracking-normal"
            />
          </label>
          <label className="grid gap-1 text-[10px] tracking-wider text-[var(--muted)] uppercase sm:col-span-2">
            Need
            <input
              value={need}
              onChange={(e) => setNeed(e.target.value)}
              placeholder="AI operations retainer for demand routing"
              className="border border-[var(--line)] bg-black/30 px-3 py-1.5 text-xs text-[var(--fg)] normal-case tracking-normal"
            />
          </label>
        </div>
        <div className="mb-3 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void launch(B2B_FUNNEL)}
            className="border border-[var(--magenta)]/50 px-3 py-1.5 text-xs tracking-wider text-[var(--magenta)] uppercase hover:bg-white/5 disabled:opacity-50"
          >
            Launch B2B Lead-to-Proposal
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void launch(FLASH_FUNNEL)}
            className="border border-[var(--lime)]/50 px-3 py-1.5 text-xs tracking-wider text-[var(--lime)] uppercase hover:bg-white/5 disabled:opacity-50"
          >
            Launch Flash Drop shadow
          </button>
          {detail && !["completed", "cancelled", "failed"].includes(detail.status) ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void cancel()}
              className="border border-[var(--line)] px-3 py-1.5 text-xs tracking-wider text-[var(--muted)] uppercase hover:bg-white/5 disabled:opacity-50"
            >
              Cancel run
            </button>
          ) : null}
        </div>
        </>
      ) : (
        <p className="text-xs text-[var(--muted)]">
          Operator key stays in this tab only. Unauthenticated visitors never
          see production drafts.
        </p>
      )}

      {state?.openRuns && adminKey && state.openRuns.length > 0 ? (
        <div className="mb-3 flex flex-wrap gap-2">
          {state.openRuns.map((run) => (
            <button
              key={run.id}
              type="button"
              onClick={() => void loadRun(adminKey, run.id)}
              className={`border px-2 py-1 text-[10px] tracking-wider uppercase ${
                detail?.id === run.id
                  ? "border-[var(--amber)] text-[var(--amber)]"
                  : "border-[var(--line)] text-[var(--muted)]"
              }`}
            >
              {shortId(run.id)} · {run.funnelId} · {run.status}
            </button>
          ))}
        </div>
      ) : null}

      {detail ? (
        <div className="border border-[var(--line)] bg-black/20 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-[family-name:var(--font-orbitron)] text-[var(--cyan)]">
              {shortId(detail.id)} · {detail.funnelId}
            </span>
            <span className="tracking-wider text-[var(--amber)] uppercase">
              {detail.status} · {detail.mode}
            </span>
          </div>
          <ol className="mt-3 space-y-2">
            {detail.steps.map((step) => (
              <li key={step.stepId} className="border border-[var(--line)]/70 p-2">
                <div className="flex flex-wrap justify-between gap-2 text-[11px]">
                  <span className="text-[var(--fg)]">
                    {step.title ?? step.stepId} · {step.role}
                  </span>
                  <span className="uppercase tracking-wider text-[var(--muted)]">
                    {step.status}
                  </span>
                </div>
                {step.error ? (
                  <p className="mt-1 text-[11px] text-[var(--magenta)]">{step.error}</p>
                ) : null}
                {artifactPreview(step.artifacts) ? (
                  <p className="mt-2 whitespace-pre-wrap text-[11px] text-[var(--fg)]/90">
                    {artifactPreview(step.artifacts)}
                  </p>
                ) : null}
                {step.artifacts ? (
                  <pre className="mt-2 max-h-64 overflow-auto text-[10px] text-[var(--muted)]">
                    {JSON.stringify(step.artifacts, null, 2)}
                  </pre>
                ) : null}
              </li>
            ))}
          </ol>

          {detail.approvals.some((row) => row.decision) ? (
            <ul className="mt-3 space-y-1 text-xs text-[var(--fg)]/90">
              {detail.approvals
                .filter((row) => row.decision)
                .map((row) => (
                  <li key={row.id}>
                    {row.stepId} · {row.decision} · {row.actor ?? "operator"}
                    {row.note ? ` · ${row.note}` : ""}
                  </li>
                ))}
            </ul>
          ) : null}

          {detail.status === "waiting_proof" ? (
            <p className="mt-3 text-[11px] tracking-wider text-[var(--cyan)] uppercase">
              Waiting proof · Stripe payment confirmation
            </p>
          ) : null}

          {pending ? (
            <div className="mt-3 border border-[var(--amber)]/40 p-3">
              <p className="text-[11px] tracking-wider text-[var(--amber)] uppercase">
                Waiting approval · {pending.stepId}
              </p>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional operator note"
                className="mt-2 w-full border border-[var(--line)] bg-black/30 px-2 py-1.5 text-xs"
                rows={2}
              />
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void decide("approve")}
                  className="border border-[var(--lime)]/50 px-3 py-1.5 text-xs tracking-wider text-[var(--lime)] uppercase hover:bg-white/5 disabled:opacity-50"
                >
                  {detail.mode === "live" ? "Approve & execute" : "Approve draft"}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void decide("reject")}
                  className="border border-[var(--magenta)]/50 px-3 py-1.5 text-xs tracking-wider text-[var(--magenta)] uppercase hover:bg-white/5 disabled:opacity-50"
                >
                  Reject
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p className="mt-2 text-[11px] text-[var(--magenta)]">{error}</p>
      ) : null}
      {state?.error ? (
        <p className="mt-2 text-[11px] text-[var(--magenta)]">{state.error}</p>
      ) : null}
    </section>
  );
}

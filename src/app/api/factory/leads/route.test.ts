import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as intakeLead } from "./route";
import {
  createMemoryFactoryStore,
  setFactoryStoreForTests,
} from "@/lib/factory/store";

const ADMIN = "lead-admin-key";
const INTAKE = "lead-intake-key";

const validLead = {
  company: "Acme Logistics",
  contactName: "Jordan Lee",
  contactEmail: "jordan@acme.example",
  need: "invoice follow-up bots",
  budgetUsd: 8000,
  notes: "Wants a 60-day pilot",
  source: "floor-intake",
};

beforeEach(() => {
  process.env.FACTORY_ADMIN_KEY = ADMIN;
  process.env.FACTORY_LEAD_INTAKE_KEY = INTAKE;
  process.env.FACTORY_MODE = "shadow";
  process.env.FACTORY_DAILY_SPEND_CAP_CENTS = "5000";
  setFactoryStoreForTests(createMemoryFactoryStore());
});

afterEach(() => {
  setFactoryStoreForTests(null);
  delete process.env.FACTORY_ADMIN_KEY;
  delete process.env.FACTORY_LEAD_INTAKE_KEY;
  delete process.env.FACTORY_MODE;
  delete process.env.FACTORY_DAILY_SPEND_CAP_CENTS;
  vi.unstubAllGlobals();
});

describe("POST /api/factory/leads", () => {
  it("rejects missing credentials", async () => {
    const response = await intakeLead(
      new Request("http://localhost/api/factory/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validLead),
      }),
    );
    expect(response.status).toBe(401);
  });

  it("accepts FACTORY_LEAD_INTAKE_KEY via x-factory-intake-key", async () => {
    const response = await intakeLead(
      new Request("http://localhost/api/factory/leads", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-factory-intake-key": INTAKE,
        },
        body: JSON.stringify(validLead),
      }),
    );
    expect(response.status).toBe(201);
  });

  it("validates required B2B fields", async () => {
    const response = await intakeLead(
      new Request("http://localhost/api/factory/leads", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ADMIN}`,
        },
        body: JSON.stringify({ company: "Acme" }),
      }),
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toMatch(/contactName|required/i);
  });

  it("propagates real lead fields into the brief, email, and invoice drafts", async () => {
    const response = await intakeLead(
      new Request("http://localhost/api/factory/leads", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ADMIN}`,
          "Idempotency-Key": "lead-idem-1",
        },
        body: JSON.stringify(validLead),
      }),
    );
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.run.funnelId).toBe("ms-hub-b2b-proposal");
    const brief = body.steps[0].artifacts.brief as {
      company: string;
      contactEmail: string;
      budgetUsd: number;
    };
    expect(brief.company).toBe("Acme Logistics");
    expect(brief.contactEmail).toBe("jordan@acme.example");
    expect(brief.budgetUsd).toBe(8000);
    const email = body.steps[1].artifacts.email as { to: string; subject: string };
    expect(email.to).toBe("jordan@acme.example");
    expect(email.subject).toMatch(/Acme Logistics/);

    const replay = await intakeLead(
      new Request("http://localhost/api/factory/leads", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ADMIN}`,
          "Idempotency-Key": "lead-idem-1",
        },
        body: JSON.stringify(validLead),
      }),
    );
    expect(replay.status).toBe(200);
    const replayBody = await replay.json();
    expect(replayBody.run.id).toBe(body.run.id);
  });
});

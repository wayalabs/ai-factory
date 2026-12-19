import { describe, expect, it } from "vitest";
import { getFunnelTemplate, B2B_LEAD_TO_PROPOSAL_ID } from "./templates";
import { executeShadowStep } from "./workers";

describe("B2B shadow workers", () => {
  const template = getFunnelTemplate(B2B_LEAD_TO_PROPOSAL_ID)!;

  it("drafts a lead brief without outbound side effects", async () => {
    const result = await executeShadowStep({
      runId: "run-1",
      mode: "shadow",
      template,
      step: template.steps[0]!,
      input: {
        lead: {
          company: "Acme Logistics",
          contactName: "Jordan Lee",
          contactEmail: "jordan@acme.example",
          need: "invoice follow-up bots",
          budgetUsd: 8000,
        },
      },
      priorArtifacts: {},
      env: {},
    });
    expect(result.status).toBe("succeeded");
    expect(result.artifacts?.draftOnly).toBe(true);
    expect(result.artifacts?.kind).toBe("lead_brief");
    const brief = result.artifacts?.brief as { company: string; notes: string };
    expect(brief.company).toBe("Acme Logistics");
    expect(brief.notes).toBe("");
  });

  it("pauses proposal email drafts at waiting_approval", async () => {
    const result = await executeShadowStep({
      runId: "run-1",
      mode: "shadow",
      template,
      step: template.steps[1]!,
      input: {},
      priorArtifacts: {},
      env: {},
    });
    expect(result.status).toBe("waiting_approval");
    expect(result.artifacts?.sendBlocked).toBe(true);
    expect(result.artifacts?.kind).toBe("proposal_email");
  });

  it("pauses invoice drafts at waiting_approval with charge blocked", async () => {
    const result = await executeShadowStep({
      runId: "run-1",
      mode: "shadow",
      template,
      step: template.steps[2]!,
      input: {},
      priorArtifacts: {},
      env: {},
    });
    expect(result.status).toBe("waiting_approval");
    expect(result.artifacts?.chargeBlocked).toBe(true);
  });
});

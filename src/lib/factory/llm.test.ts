import { describe, expect, it } from "vitest";
import { generateStructuredDraft } from "./llm";

describe("generateStructuredDraft", () => {
  it("falls back to deterministic drafts when no LLM key is set", async () => {
    const result = await generateStructuredDraft(
      {
        system: "draft",
        prompt: "draft",
        fallback: { subject: "Hello", draftOnly: true },
      },
      {},
    );
    expect(result.provider).toBe("deterministic");
    expect(result.costCents).toBe(0);
    expect(result.output.subject).toBe("Hello");
  });
});

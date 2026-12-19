import type { FactoryEnv } from "./mode";

export type LlmDraftRequest = {
  system: string;
  prompt: string;
  /** Used when no provider key is configured or the provider call fails. */
  fallback: Record<string, unknown>;
};

export type LlmDraftResult = {
  provider: "openai" | "groq" | "deterministic";
  model: string | null;
  costCents: number;
  output: Record<string, unknown>;
};

const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

function envKey(env: FactoryEnv, name: string): string | null {
  const value = env[name]?.trim() ?? "";
  return value.length > 0 ? value : null;
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  try {
    const parsed = JSON.parse(candidate) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  return null;
}

async function callChatCompletions(opts: {
  url: string;
  apiKey: string;
  model: string;
  system: string;
  prompt: string;
}): Promise<Record<string, unknown> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(opts.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${opts.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: opts.model,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: opts.system },
          { role: "user", content: opts.prompt },
        ],
      }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const body = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = body.choices?.[0]?.message?.content;
    if (!content) return null;
    return parseJsonObject(content);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Provider-agnostic draft generator.
 * Uses OPENAI_API_KEY or GROQ_API_KEY when set; otherwise returns the
 * deterministic fallback so local/CI/shadow runs never require credits.
 */
export async function generateStructuredDraft(
  request: LlmDraftRequest,
  env: FactoryEnv = process.env,
): Promise<LlmDraftResult> {
  const openai = envKey(env, "OPENAI_API_KEY");
  const groq = envKey(env, "GROQ_API_KEY");

  if (openai) {
    const model = env.OPENAI_MODEL?.trim() || "gpt-4o-mini";
    const output = await callChatCompletions({
      url: OPENAI_URL,
      apiKey: openai,
      model,
      system: request.system,
      prompt: request.prompt,
    });
    if (output) {
      return { provider: "openai", model, costCents: 2, output };
    }
  }

  if (groq) {
    const model = env.GROQ_MODEL?.trim() || "llama-3.1-8b-instant";
    const output = await callChatCompletions({
      url: GROQ_URL,
      apiKey: groq,
      model,
      system: request.system,
      prompt: request.prompt,
    });
    if (output) {
      return { provider: "groq", model, costCents: 1, output };
    }
  }

  return {
    provider: "deterministic",
    model: null,
    costCents: 0,
    output: request.fallback,
  };
}

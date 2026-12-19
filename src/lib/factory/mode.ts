import type { FactoryMode } from "./types-live";

/** Loose env bag so tests can pass partial process.env objects. */
export type FactoryEnv = Record<string, string | undefined>;

const MODE_RANK: Record<FactoryMode, number> = {
  sandbox: 0,
  shadow: 1,
  live: 2,
};

export function factoryMode(env: FactoryEnv = process.env): FactoryMode {
  const raw = (env.FACTORY_MODE ?? "sandbox").trim().toLowerCase();
  if (raw === "shadow" || raw === "live") return raw;
  return "sandbox";
}

export function parseRequestedMode(
  value: unknown,
  fallback: FactoryMode,
): FactoryMode | null {
  if (value == null || value === "") return fallback;
  if (value === "sandbox" || value === "shadow" || value === "live") return value;
  return null;
}

/** A run may not request a mode more privileged than FACTORY_MODE. */
export function modeAllowed(requested: FactoryMode, ceiling: FactoryMode): boolean {
  return MODE_RANK[requested] <= MODE_RANK[ceiling];
}

export function dailySpendCapCents(
  env: FactoryEnv = process.env,
): number {
  const raw = env.FACTORY_DAILY_SPEND_CAP_CENTS?.trim();
  if (!raw) return 5000;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return 5000;
  return parsed;
}

export function utcDayStartIso(now = new Date()): string {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  ).toISOString();
}

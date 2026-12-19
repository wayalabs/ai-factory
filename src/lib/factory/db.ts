import { neon } from "@neondatabase/serverless";
import { factoryMode, type FactoryEnv } from "./mode";

export { factoryMode };

export function databaseUrl(env: FactoryEnv = process.env): string | null {
  const url = env.DATABASE_URL?.trim() ?? "";
  return url.length > 0 ? url : null;
}

export type FactorySql = (
  strings: TemplateStringsArray,
  ...params: unknown[]
) => Promise<Record<string, unknown>[]>;

export function createFactorySql(
  env: FactoryEnv = process.env,
): FactorySql | null {
  const url = databaseUrl(env);
  if (!url) return null;
  return neon(url) as FactorySql;
}

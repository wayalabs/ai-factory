import type { FactoryEnv } from "../mode";

export function parseAllowlistDomains(
  env: FactoryEnv = process.env,
): string[] | null {
  const raw = env.FACTORY_LIVE_ALLOWLIST_DOMAINS?.trim() ?? "";
  if (!raw) return null;
  const domains = raw
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);
  return domains.length > 0 ? domains : null;
}

export function emailDomain(email: string): string | null {
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf("@");
  if (at <= 0 || at === trimmed.length - 1) return null;
  const domain = trimmed.slice(at + 1);
  return domain.length > 0 ? domain : null;
}

/**
 * When FACTORY_LIVE_ALLOWLIST_DOMAINS is set, the recipient domain must match
 * one of the comma-separated entries (case-insensitive). Unset means no extra
 * domain gate.
 */
export function recipientDomainAllowed(
  email: string,
  env: FactoryEnv = process.env,
): { ok: true } | { ok: false; error: string } {
  const allowlist = parseAllowlistDomains(env);
  if (!allowlist) return { ok: true };
  const domain = emailDomain(email);
  if (!domain) {
    return {
      ok: false,
      error: "Recipient email is missing a domain; live outbound is blocked.",
    };
  }
  if (!allowlist.includes(domain)) {
    return {
      ok: false,
      error: `Recipient domain ${domain} is not on FACTORY_LIVE_ALLOWLIST_DOMAINS; live outbound blocked.`,
    };
  }
  return { ok: true };
}

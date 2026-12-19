import { describe, expect, it } from "vitest";
import { authenticateOperator } from "./auth";

function req(headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/factory/runs", { headers });
}

describe("authenticateOperator", () => {
  it("returns 503 when no operator secrets are configured", () => {
    const result = authenticateOperator(req(), {});
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(503);
  });

  it("accepts FACTORY_ADMIN_KEY via Bearer and x-factory-admin-key", () => {
    const env = { FACTORY_ADMIN_KEY: "secret-admin" };
    expect(
      authenticateOperator(req({ Authorization: "Bearer secret-admin" }), env),
    ).toEqual({ ok: true, actor: "operator" });
    expect(
      authenticateOperator(req({ "x-factory-admin-key": "secret-admin" }), env),
    ).toEqual({ ok: true, actor: "operator" });
  });

  it("accepts CRON_SECRET as operator-equivalent", () => {
    const env = { CRON_SECRET: "cron-secret" };
    expect(
      authenticateOperator(req({ Authorization: "Bearer cron-secret" }), env),
    ).toEqual({ ok: true, actor: "cron" });
  });

  it("rejects missing or invalid credentials", () => {
    const env = { FACTORY_ADMIN_KEY: "secret-admin" };
    const missing = authenticateOperator(req(), env);
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.status).toBe(401);
    const bad = authenticateOperator(
      req({ Authorization: "Bearer nope" }),
      env,
    );
    expect(bad.ok).toBe(false);
  });
});

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET, POST } from "./route";
import { resetState } from "@/lib/engine/orchestrator";

const ADMIN_KEY = "test-factory-admin-key";

beforeEach(() => {
  resetState();
  process.env.FACTORY_ADMIN_KEY = ADMIN_KEY;
});

afterEach(() => {
  delete process.env.FACTORY_ADMIN_KEY;
});

describe("GET /api/factory", () => {
  it("returns orchestrator state", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.factories).toHaveLength(3);
    expect(body.commandLevel).toBe(1);
  });
});

describe("POST /api/factory", () => {
  it("rejects unauthenticated mutations of process-wide state", async () => {
    const response = await POST(
      new Request("http://localhost/api/factory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "tick" }),
      }),
    );
    expect(response.status).toBe(401);
  });

  it("retires authenticated process-wide mutations", async () => {
    const response = await POST(
      new Request("http://localhost/api/factory", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ADMIN_KEY}`,
        },
        body: JSON.stringify({ action: "tick" }),
      }),
    );
    expect(response.status).toBe(410);
    const body = await response.json();
    expect(body.error).toMatch(/retired/i);
  });

  it("rejects invalid JSON after auth", async () => {
    const response = await POST(
      new Request("http://localhost/api/factory", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-factory-admin-key": ADMIN_KEY,
        },
        body: "{",
      }),
    );
    expect(response.status).toBe(400);
  });

  it("rejects unknown actions", async () => {
    const response = await POST(
      new Request("http://localhost/api/factory", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ADMIN_KEY}`,
        },
        body: JSON.stringify({ action: "explode" }),
      }),
    );
    expect(response.status).toBe(400);
  });
});

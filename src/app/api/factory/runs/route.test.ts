import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as createRun } from "./route";
import { GET as getRun } from "./[id]/route";
import { POST as approveRun } from "./[id]/approve/route";
import { POST as cancelRun } from "./[id]/cancel/route";
import { GET as getState } from "../state/route";
import {
  createMemoryFactoryStore,
  setFactoryStoreForTests,
} from "@/lib/factory/store";

const ADMIN = "route-admin-key";

function headers(extra: Record<string, string> = {}) {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${ADMIN}`,
    ...extra,
  };
}

beforeEach(() => {
  process.env.FACTORY_ADMIN_KEY = ADMIN;
  process.env.FACTORY_MODE = "shadow";
  process.env.FACTORY_DAILY_SPEND_CAP_CENTS = "5000";
  setFactoryStoreForTests(createMemoryFactoryStore());
});

afterEach(() => {
  setFactoryStoreForTests(null);
  delete process.env.FACTORY_ADMIN_KEY;
  delete process.env.FACTORY_MODE;
  delete process.env.FACTORY_DAILY_SPEND_CAP_CENTS;
});

describe("control plane routes", () => {
  it("enforces operator auth on run creation", async () => {
    const response = await createRun(
      new Request("http://localhost/api/factory/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ funnelId: "ms-hub-b2b-proposal" }),
      }),
    );
    expect(response.status).toBe(401);
  });

  it("creates a B2B run, returns detail, and records approve", async () => {
    const created = await createRun(
      new Request("http://localhost/api/factory/runs", {
        method: "POST",
        headers: headers({ "Idempotency-Key": "route-idem-1" }),
        body: JSON.stringify({
          funnelId: "ms-hub-b2b-proposal",
          mode: "shadow",
        }),
      }),
    );
    expect(created.status).toBe(201);
    const body = await created.json();
    expect(body.run.status).toBe("waiting_approval");

    const replay = await createRun(
      new Request("http://localhost/api/factory/runs", {
        method: "POST",
        headers: headers({ "Idempotency-Key": "route-idem-1" }),
        body: JSON.stringify({
          funnelId: "ms-hub-b2b-proposal",
          mode: "shadow",
        }),
      }),
    );
    expect(replay.status).toBe(200);
    const replayBody = await replay.json();
    expect(replayBody.run.id).toBe(body.run.id);

    const detailRes = await getRun(
      new Request(`http://localhost/api/factory/runs/${body.run.id}`, {
        headers: headers(),
      }),
      { params: Promise.resolve({ id: body.run.id }) },
    );
    expect(detailRes.status).toBe(200);
    const detail = await detailRes.json();
    expect(detail.steps).toHaveLength(3);

    const approved = await approveRun(
      new Request(`http://localhost/api/factory/runs/${body.run.id}/approve`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          stepId: "proposal-email",
          decision: "approve",
          note: "ship the draft internally",
        }),
      }),
      { params: Promise.resolve({ id: body.run.id }) },
    );
    expect(approved.status).toBe(200);
    const approvedBody = await approved.json();
    expect(approvedBody.steps[2].status).toBe("waiting_approval");
  });

  it("cancels a run", async () => {
    const created = await createRun(
      new Request("http://localhost/api/factory/runs", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ funnelId: "ms-nc-flash", mode: "shadow" }),
      }),
    );
    const body = await created.json();
    const cancelled = await cancelRun(
      new Request(`http://localhost/api/factory/runs/${body.run.id}/cancel`, {
        method: "POST",
        headers: headers(),
      }),
      { params: Promise.resolve({ id: body.run.id }) },
    );
    expect(cancelled.status).toBe(200);
    const run = await cancelled.json();
    expect(run.status).toBe("cancelled");
  });

  it("returns sandbox-safe state for visitors", async () => {
    const response = await getState(
      new Request("http://localhost/api/factory/state"),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.sandboxPlayable).toBe(true);
    expect(body.openRuns).toEqual([]);
  });

  it("rejects a presented but invalid operator key on state", async () => {
    const response = await getState(
      new Request("http://localhost/api/factory/state", {
        headers: { Authorization: "Bearer wrong-key" },
      }),
    );
    expect(response.status).toBe(401);
  });
});

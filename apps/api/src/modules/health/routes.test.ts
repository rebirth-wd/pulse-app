import { describe, expect, it } from "vitest";
import { HealthResponse } from "@rebirth-wd/shared";
import { createApp } from "../../app";
import { health } from "./routes";

describe("health module", () => {
  const app = createApp([health]);

  it("GET /v1/health returns the shared contract shape", async () => {
    const res = await app.request("/v1/health");
    expect(res.status).toBe(200);
    expect(HealthResponse.parse(await res.json())).toEqual({ ok: true, version: "v1" });
  });

  it("unversioned paths 404", async () => {
    const res = await app.request("/health");
    expect(res.status).toBe(404);
  });
});

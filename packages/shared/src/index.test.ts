import { describe, expect, it } from "vitest";
import { API_VERSION, HealthResponse } from "./index";

describe("HealthResponse", () => {
  it("accepts the v1 health shape", () => {
    expect(HealthResponse.parse({ ok: true, version: API_VERSION })).toEqual({ ok: true, version: "v1" });
  });
  it("rejects a wrong version", () => {
    expect(HealthResponse.safeParse({ ok: true, version: "v0" }).success).toBe(false);
  });
});

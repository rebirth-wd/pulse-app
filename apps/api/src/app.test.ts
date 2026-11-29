import { describe, expect, it, vi } from "vitest";
import { createApp, createScheduled } from "./app";
import type { Bindings, PulseModule } from "./types";

describe("module registry wiring", () => {
  it("an app with no modules still builds and 404s", async () => {
    const res = await createApp([]).request("/v1/health");
    expect(res.status).toBe(404);
  });

  it("scheduled runs every module job and isolates failures", async () => {
    const ok = vi.fn(async () => {});
    const bad = vi.fn(async () => {
      throw new Error("x");
    });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const mods: PulseModule[] = [
      { name: "a", jobs: [{ name: "bad", run: bad }] },
      { name: "b", jobs: [{ name: "ok", run: ok }] },
    ];
    const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
    await createScheduled(mods)({} as ScheduledController, {} as Bindings, ctx);
    expect(bad).toHaveBeenCalledOnce();
    expect(ok).toHaveBeenCalledOnce();
    expect(err).toHaveBeenCalledWith("cron job bad failed", expect.any(Error));
  });
});

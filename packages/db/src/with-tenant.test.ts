import { describe, expect, it } from "vitest";
import { withTenant, type QueryClient } from "./with-tenant";

const TENANT = "3f1c2a7e-8b4d-4c1e-9a2b-1234567890ab";

function recorder() {
  const calls: Array<[string, unknown[] | undefined]> = [];
  const client: QueryClient = {
    async query(text, values) {
      calls.push([text, values]);
      return { rows: [] };
    },
  };
  return { client, calls };
}

describe("withTenant", () => {
  it("sets app.tenant_id transaction-locally and commits", async () => {
    const { client, calls } = recorder();
    const out = await withTenant(client, TENANT, async (tx) => {
      await tx.query("SELECT 1");
      return 42;
    });
    expect(out).toBe(42);
    expect(calls).toEqual([
      ["BEGIN", undefined],
      ["SELECT set_config('app.tenant_id', $1, true)", [TENANT]],
      ["SELECT 1", undefined],
      ["COMMIT", undefined],
    ]);
  });

  it("rolls back and rethrows when fn fails", async () => {
    const { client, calls } = recorder();
    await expect(
      withTenant(client, TENANT, async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(calls.at(-1)).toEqual(["ROLLBACK", undefined]);
    expect(calls.some(([t]) => t === "COMMIT")).toBe(false);
  });

  it("rejects a non-UUID tenant id before touching the DB", async () => {
    const { client, calls } = recorder();
    await expect(withTenant(client, "1; DROP TABLE x", async () => 1)).rejects.toThrow(/UUID/);
    expect(calls).toEqual([]);
  });
});

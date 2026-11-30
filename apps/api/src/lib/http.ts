import type { Context } from "hono";
import type { AppEnv } from "../types";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Schema<T> {
  safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: Array<{ path: PropertyKey[]; message: string }> } };
}

/** Reads a small JSON body (any content type) and validates it. On failure `res` is the 422 to return. */
export async function readBody<T>(c: Context<AppEnv>, schema: Schema<T>, maxBytes = 16 * 1024): Promise<{ ok: true; data: T } | { ok: false; res: Response }> {
  const raw = await c.req.text();
  let json: unknown;
  try {
    json = raw.length <= maxBytes ? JSON.parse(raw || "{}") : undefined;
  } catch {
    json = undefined;
  }
  const parsed = schema.safeParse(json);
  if (parsed.success) return { ok: true, data: parsed.data };
  const fields: Record<string, string> = {};
  for (const i of parsed.error.issues) fields[i.path.map(String).join(".") || "_"] ??= i.message;
  return { ok: false, res: c.json({ error: "validation", fields }, 422) };
}

/** `waitUntil` that also works without an ExecutionContext (tests). */
export function background(c: Context<AppEnv>, p: Promise<unknown>): void {
  try {
    c.executionCtx.waitUntil(p);
  } catch {
    void p.catch(() => {});
  }
}

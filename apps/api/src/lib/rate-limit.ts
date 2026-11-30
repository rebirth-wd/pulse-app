import type { Bindings } from "../types";

/**
 * Flood protection for public write routes (D46), on Cloudflare's rate limiting binding. Counts are approximate
 * and per Cloudflare location, so this bounds a flood; it is not an exact quota. No binding (tests, local runs
 * without one) or `RATE_LIMIT: "off"` means no limit. A limiter that fails lets the request through: a real
 * enquiry is worth more than a blocked one.
 */
export async function withinLimit(env: Bindings, limiter: RateLimit | undefined, key: string): Promise<boolean> {
  if (!limiter || env.RATE_LIMIT === "off") return true;
  try {
    return (await limiter.limit({ key })).success;
  } catch (err) {
    console.error("rate limiter failed; request allowed", err);
    return true;
  }
}

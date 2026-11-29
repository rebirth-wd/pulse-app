/**
 * Per-client feature toggles (Phase 1 prototype). The operator switches a feature on for one business; until
 * then nothing of it runs or shows. Feature modules guard their /dashboard/* routes with `requireFeature`
 * and check `features` on queue jobs; they hold no other gating logic.
 */
import type { FeatureKey } from "@rebirth-wd/shared";
import type { MiddlewareHandler } from "hono";
import type { AppEnv, Bindings } from "../types";
import { smsSetup } from "./sms";

/** 404 `feature_off` unless the operator switched `feature` on for the tenant in the session. Use after dashboardAuth. */
export function requireFeature(feature: FeatureKey): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const { features } = await c.var.entitlements();
    if (!features.includes(feature)) return c.json({ error: "feature_off", feature }, 404);
    await next();
  };
}

/**
 * Whether a feature can be switched on at all in this deployment. SMS needs a provider; until one is
 * configured its toggle shows the reason and the API refuses to enable it.
 */
export function featureAvailability(env: Bindings, feature: FeatureKey): { available: true } | { available: false; note: string } {
  if (feature === "sms") {
    const s = smsSetup(env);
    if (!s.ready) return { available: false, note: s.reason };
  }
  return { available: true };
}

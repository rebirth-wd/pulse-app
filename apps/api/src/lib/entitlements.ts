/**
 * Plans and feature gating (D33). The database computes a tenant's effective modules (plan, Stripe status,
 * operator overrides); this file only carries them to the routes. Modules declare `requires` in their
 * PulseModule and stay free of plan logic.
 */
import { tenantEntitlements, tenantFeatures } from "@rebirth-wd/db";
import { SubscriptionStatus, type Entitlements, type ModuleKey, type ModuleLocked } from "@rebirth-wd/shared";
import type { MiddlewareHandler } from "hono";
import type { App, AppEnv, TenantAccess } from "../types";

/** No subscription row: nothing is unlocked (fail closed). */
const NONE: TenantAccess = { plan: "free", source: "free", status: "active", modules: [], currentPeriodEnd: null, cancelAtPeriodEnd: false, hasCustomer: false, features: [] };

/** Mounted once by createApp on /v1/dashboard/*, after dashboardAuth. One query, only when a route asks. */
export const loadEntitlements: MiddlewareHandler<AppEnv> = async (c, next) => {
  let loaded: Promise<TenantAccess> | undefined;
  c.set("entitlements", () => {
    loaded ??= (async () => {
      const db = await c.var.db();
      const e = await tenantEntitlements(db, c.var.auth.tenantId);
      if (!e) return NONE;
      // Features the operator switched on for this business. Off by default, never part of a plan.
      const features = await tenantFeatures(db, c.var.auth.tenantId);
      const status = SubscriptionStatus.safeParse(e.status);
      return {
        plan: e.plan,
        source: e.source,
        status: status.success ? status.data : "incomplete",
        modules: e.modules,
        currentPeriodEnd: e.currentPeriodEnd?.toISOString() ?? null,
        cancelAtPeriodEnd: e.cancelAtPeriodEnd,
        hasCustomer: e.hasCustomer,
        features,
      };
    })();
    return loaded;
  });
  await next();
};

/** What the browser may see: everything but the Stripe-customer flag. */
export function publicEntitlements(a: TenantAccess): Entitlements {
  return { plan: a.plan, source: a.source, status: a.status, modules: a.modules, currentPeriodEnd: a.currentPeriodEnd, cancelAtPeriodEnd: a.cancelAtPeriodEnd };
}

/** 402 `module_locked` unless the tenant's plan includes `module`. Use after dashboardAuth. */
export function requireModule(module: ModuleKey): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const { modules } = await c.var.entitlements();
    if (!modules.includes(module)) return c.json<ModuleLocked>({ error: "module_locked", module }, 402);
    await next();
  };
}

const ROUTE_METHODS = new Set(["get", "post", "put", "patch", "delete", "all"]);

/**
 * The app as a module with `requires` sees it: every /dashboard/* route it registers is guarded by
 * requireModule first. Public routes and other modules' routes are untouched.
 */
export function gated(app: App, module: ModuleKey): App {
  const guard = requireModule(module);
  return new Proxy(app, {
    get(target, prop, receiver) {
      if (typeof prop === "string" && ROUTE_METHODS.has(prop)) {
        const register = Reflect.get(target, prop, receiver) as (path: string, ...handlers: unknown[]) => unknown;
        return (path: string, ...handlers: unknown[]) => {
          register.call(target, path, ...(path.startsWith("/dashboard/") ? [guard, ...handlers] : handlers));
          return receiver as App;
        };
      }
      return Reflect.get(target, prop, receiver) as unknown;
    },
  });
}

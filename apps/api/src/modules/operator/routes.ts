import { operatorRepo, OperatorError, type OperatorErrorCode, type OperatorRepo } from "@rebirth-wd/db";
import {
  LinkOrgBody,
  ModuleKey,
  PlanFeaturesUpdate,
  SetModuleBody,
  SetPlanBody,
  SuspendBody,
  TenantCreate,
  type LinkRequest,
  type OperatorAuditEntry,
  type OperatorLead,
  type OperatorMe,
  type OperatorNotifications,
  type OperatorOverview,
  type OperatorTenant,
  type OperatorTenantPlan,
  type PlanFeatures,
  type TenantCreated,
} from "@rebirth-wd/shared";
import type { Context } from "hono";
import type { AppEnv, PulseModule } from "../../types";
import { dropPlansCache } from "../../lib/plans";
import { makeSiteKey, STARTER_FORM, starterConsent } from "../../lib/starter";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const iso = (d: Date | null) => (d ? d.toISOString() : null);

const STATUS: Record<OperatorErrorCode, 404 | 409 | 422 | 429> = {
  unknown_plan: 422,
  unknown_module: 422,
  unknown_mode: 422,
  stripe_subscription_active: 409,
  invalid_org_id: 422,
  org_in_use: 409,
  tenant_not_found: 404,
  request_not_found: 404,
  site_key_in_use: 409,
  too_many_requests: 429,
};

type Repo = OperatorRepo;
const repo = async (c: Context<AppEnv>): Promise<Repo> => operatorRepo(await c.var.db(), c.var.operator.userId);

interface Schema<T> {
  safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: Array<{ path: PropertyKey[]; message: string }> } };
}

async function body<T>(c: Context<AppEnv>, schema: Schema<T>): Promise<{ ok: true; data: T } | { ok: false; res: Response }> {
  const raw = await c.req.text();
  let json: unknown;
  try {
    json = raw.length <= 16 * 1024 ? JSON.parse(raw || "{}") : undefined;
  } catch {
    json = undefined;
  }
  const parsed = schema.safeParse(json);
  if (parsed.success) return { ok: true, data: parsed.data };
  const fields: Record<string, string> = {};
  for (const i of parsed.error.issues) fields[i.path.map(String).join(".") || "_"] ??= i.message;
  return { ok: false, res: c.json({ error: "validation", fields }, 422) };
}

/** Maps the SQL functions' known errors to HTTP. */
async function act(c: Context<AppEnv>, fn: () => Promise<void>): Promise<Response> {
  try {
    await fn();
    return c.json({ ok: true as const });
  } catch (e) {
    if (e instanceof OperatorError) return c.json({ error: e.code }, STATUS[e.code]);
    throw e;
  }
}

const toRequest = (r: Awaited<ReturnType<Repo["linkRequests"]>>[number]): LinkRequest => ({
  orgId: r.orgId,
  orgName: r.orgName,
  status: r.status,
  requestedAt: r.requestedAt.toISOString(),
});

/** Every tenant has a subscription row (trigger). If one were ever missing it reads as Free with nothing unlocked. */
const toPlan = (p: Awaited<ReturnType<Repo["plans"]>>[number] | undefined): OperatorTenantPlan =>
  p
    ? {
        plan: p.plan as OperatorTenantPlan["plan"],
        source: p.source as OperatorTenantPlan["source"],
        status: p.status as OperatorTenantPlan["status"],
        currentPeriodEnd: iso(p.currentPeriodEnd),
        cancelAtPeriodEnd: p.cancelAtPeriodEnd,
        stripeManaged: p.hasStripeSubscription,
        modules: p.modules as OperatorTenantPlan["modules"],
        granted: p.granted as OperatorTenantPlan["granted"],
        revoked: p.revoked as OperatorTenantPlan["revoked"],
      }
    : { plan: "free", source: "free", status: "active", currentPeriodEnd: null, cancelAtPeriodEnd: false, stripeManaged: false, modules: [], granted: [], revoked: [] };

/**
 * Operator (super-admin) dashboard API (D28-D31): all businesses, link requests, the bell, linking, suspending
 * and onboarding. Auth is mounted once on /v1/operator/* by createApp. Cross-tenant data comes only from the
 * audited SECURITY DEFINER functions (packages/db operatorRepo), never from bypassing RLS.
 */
export const operator: PulseModule = {
  name: "operator",
  routes(app) {
    app.get("/operator/me", (c) => c.json<OperatorMe>({ userId: c.var.operator.userId }));

    app.get("/operator/overview", async (c) => {
      const r = await repo(c);
      // One connection: pg runs these one after another.
      const tenants = await r.tenants();
      const requests = await r.linkRequests();
      const plans = new Map((await r.plans()).map((p) => [p.tenantId, p]));
      return c.json<OperatorOverview>({
        tenants: tenants.map(
          (t): OperatorTenant => ({
            id: t.id,
            name: t.name,
            notifyEmail: t.notifyEmail,
            clerkOrgId: t.clerkOrgId,
            suspendedAt: iso(t.suspendedAt),
            createdAt: t.createdAt.toISOString(),
            siteKeys: t.siteKeys,
            leadCount: t.leadCount,
            newCount: t.newCount,
            overdueCount: t.overdueCount,
            lastLeadAt: iso(t.lastLeadAt),
            billing: toPlan(plans.get(t.id)),
          }),
        ),
        requests: requests.map(toRequest),
      });
    });

    app.get("/operator/notifications", async (c) => {
      const r = await repo(c);
      // One client, so run sequentially: pg queues queries on one connection anyway.
      const leads = await r.recentLeads(20);
      const requests = await r.linkRequests();
      const tenants = await r.tenants();
      return c.json<OperatorNotifications>({
        leads: leads.map((l): OperatorLead => ({ ...l, createdAt: l.createdAt.toISOString() })),
        pendingRequests: requests.filter((q) => q.status === "pending").map(toRequest),
        overdue: tenants.filter((t) => t.overdueCount > 0).map((t) => ({ tenantId: t.id, tenantName: t.name, count: t.overdueCount })),
      });
    });

    app.get("/operator/audit", async (c) => {
      const items = await (await repo(c)).audit(100);
      return c.json<{ items: OperatorAuditEntry[] }>({ items: items.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })) });
    });

    app.post("/operator/tenants", async (c) => {
      const b = await body(c, TenantCreate);
      if (!b.ok) return b.res;
      const origin = new URL(b.data.website).origin;
      const siteKey = makeSiteKey(b.data.name);
      const r = await repo(c);
      try {
        const created = await r.createTenant({
          name: b.data.name,
          notifyEmail: b.data.notifyEmail,
          siteKey,
          siteName: b.data.name,
          allowedOrigins: [origin],
          privacyUrl: b.data.privacyUrl ?? `${origin}/privacy/`,
          consentText: starterConsent(b.data.name),
          formConfig: STARTER_FORM,
          orgId: b.data.orgId ?? null,
        });
        return c.json<TenantCreated>({ ...created, siteKey }, 201);
      } catch (e) {
        if (e instanceof OperatorError) return c.json({ error: e.code }, STATUS[e.code]);
        throw e;
      }
    });

    app.put("/operator/tenants/:id/org", async (c) => {
      const id = c.req.param("id");
      if (!UUID.test(id)) return c.json({ error: "tenant_not_found" }, 404);
      const b = await body(c, LinkOrgBody);
      if (!b.ok) return b.res;
      const r = await repo(c);
      return act(c, () => r.link(id, b.data.orgId));
    });

    app.post("/operator/tenants/:id/unlink", async (c) => {
      const id = c.req.param("id");
      if (!UUID.test(id)) return c.json({ error: "tenant_not_found" }, 404);
      const r = await repo(c);
      return act(c, () => r.unlink(id));
    });

    app.post("/operator/tenants/:id/suspend", async (c) => {
      const id = c.req.param("id");
      if (!UUID.test(id)) return c.json({ error: "tenant_not_found" }, 404);
      const b = await body(c, SuspendBody);
      if (!b.ok) return b.res;
      const r = await repo(c);
      return act(c, () => r.setSuspended(id, b.data.suspended));
    });

    // Plans (D41): comp a client, move one back to Free, or add/remove a single module. Audited in SQL.
    app.put("/operator/tenants/:id/plan", async (c) => {
      const id = c.req.param("id");
      if (!UUID.test(id)) return c.json({ error: "tenant_not_found" }, 404);
      const b = await body(c, SetPlanBody);
      if (!b.ok) return b.res;
      const r = await repo(c);
      return act(c, () => r.setPlan(id, b.data.plan));
    });

    app.put("/operator/tenants/:id/modules/:module", async (c) => {
      const id = c.req.param("id");
      if (!UUID.test(id)) return c.json({ error: "tenant_not_found" }, 404);
      const module = ModuleKey.safeParse(c.req.param("module"));
      if (!module.success) return c.json({ error: "unknown_module" }, 422);
      const b = await body(c, SetModuleBody);
      if (!b.ok) return b.res;
      const r = await repo(c);
      return act(c, () => r.setModule(id, module.data, b.data.mode));
    });

    // Plan features (D62): which modules each plan includes. The database is the source; gating reads it in the
    // entitlement query it already runs. Saves and resets are audited in SQL. Prices and Stripe are not touched.
    const planFeatures = async (r: Repo): Promise<PlanFeatures> => ({
      plans: (await r.planFeatures()).map((p) => ({ plan: p.plan, modules: p.modules, defaults: p.defaults, businesses: p.businesses }) as PlanFeatures["plans"][number]),
    });

    app.get("/operator/plan-features", async (c) => c.json<PlanFeatures>(await planFeatures(await repo(c))));

    app.put("/operator/plan-features", async (c) => {
      const b = await body(c, PlanFeaturesUpdate);
      if (!b.ok) return b.res;
      const r = await repo(c);
      try {
        await r.setPlanFeatures(Object.fromEntries(b.data.plans.map((p) => [p.plan, p.modules])));
      } catch (e) {
        if (e instanceof OperatorError) return c.json({ error: e.code }, STATUS[e.code]);
        throw e;
      }
      await dropPlansCache();
      return c.json<PlanFeatures>(await planFeatures(r));
    });

    app.post("/operator/plan-features/reset", async (c) => {
      const r = await repo(c);
      await r.resetPlanFeatures();
      await dropPlansCache();
      return c.json<PlanFeatures>(await planFeatures(r));
    });

    app.post("/operator/link-requests/:orgId/decline", async (c) => {
      const r = await repo(c);
      return act(c, () => r.declineRequest(c.req.param("orgId")));
    });
  },
};

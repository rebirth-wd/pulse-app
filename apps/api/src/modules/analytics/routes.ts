import { inTenant } from "@rebirth-wd/db";
import { AnalyticsReportQuery, AnalyticsSourceCreate, PLANS, type AnalyticsOverview, type AnalyticsReport, type AnalyticsSource } from "@rebirth-wd/shared";
import { requireAdmin } from "../../lib/auth";
import { withClient } from "../../lib/db";
import type { PulseModule } from "../../types";
import { addDays, eachDay, todayIn } from "./dates";
import { syncAnalytics } from "./jobs";
import { providerStatus, syncSource, toSource } from "./service";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** "Check again" is for after fixing access at the provider, not for polling. */
const RESYNC_EVERY_MS = 60_000;

const sum = (rows: { visitors: number; pageviews: number }[]) => rows.reduce((t, r) => ({ visitors: t.visitors + r.visitors, pageviews: t.pageviews + r.pageviews }), { visitors: 0, pageviews: 0 });

/** Website analytics (D37): connect a website's analytics, read daily totals. Free on every plan (D32). */
export const analytics: PulseModule = {
  name: "analytics",
  requires: "analytics",
  jobs: [syncAnalytics],
  routes(app) {
    app.get("/dashboard/analytics", async (c) => {
      const { plan } = await c.var.entitlements();
      const sources = await inTenant(await c.var.db(), c.var.auth.tenantId, (r) => r.analytics.sources.list());
      return c.json<AnalyticsOverview>({ sources: sources.map(toSource), maxSources: PLANS[plan].sites, providers: providerStatus(c.env) });
    });

    app.post("/dashboard/analytics/sources", requireAdmin, async (c) => {
      const parsed = AnalyticsSourceCreate.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        const fields: Record<string, string> = {};
        for (const i of parsed.error.issues) fields[i.path.join(".") || "_"] ??= i.message;
        return c.json({ error: "validation", fields }, 422);
      }
      if (!providerStatus(c.env)[parsed.data.provider].enabled) return c.json({ error: "provider_off" }, 409);
      const { plan } = await c.var.entitlements();
      const { tenantId } = c.var.auth;
      const created = await inTenant(await c.var.db(), tenantId, async (r) => {
        if ((await r.analytics.sources.list()).length >= PLANS[plan].sites) return "limit_reached" as const;
        return (await r.analytics.sources.create(parsed.data)) ?? ("duplicate" as const);
      });
      if (typeof created === "string") return c.json({ error: created }, 409);
      // First numbers without waiting for the next cron tick. Its own DB client: the request's closes first.
      const first = withClient(c.var.deps, c.env, (db) => syncSource(db, c.env, tenantId, created.id, 1)).catch(() => undefined);
      try {
        c.executionCtx.waitUntil(first);
      } catch {
        await first; // no execution context (tests, some local runs)
      }
      return c.json<AnalyticsSource>(toSource(created), 201);
    });

    app.post("/dashboard/analytics/sources/:id/sync", requireAdmin, async (c) => {
      const id = c.req.param("id");
      const { tenantId } = c.var.auth;
      const db = await c.var.db();
      const source = UUID.test(id) ? await inTenant(db, tenantId, (r) => r.analytics.sources.get(id)) : undefined;
      if (!source) return c.json({ error: "not_found" }, 404);
      if (source.lastAttemptAt && Date.now() - source.lastAttemptAt.getTime() < RESYNC_EVERY_MS) return c.json({ error: "too_soon" }, 429);
      await syncSource(db, c.env, tenantId, id, 1);
      const after = await inTenant(db, tenantId, (r) => r.analytics.sources.get(id));
      return after ? c.json<AnalyticsSource>(toSource(after)) : c.json({ error: "not_found" }, 404);
    });

    app.delete("/dashboard/analytics/sources/:id", requireAdmin, async (c) => {
      const id = c.req.param("id");
      const removed = UUID.test(id) && (await inTenant(await c.var.db(), c.var.auth.tenantId, (r) => r.analytics.sources.remove(id)));
      return removed ? c.body(null, 204) : c.json({ error: "not_found" }, 404);
    });

    app.get("/dashboard/analytics/sources/:id/report", async (c) => {
      const id = c.req.param("id");
      const query = AnalyticsReportQuery.safeParse({ days: c.req.query("days") });
      if (!query.success) return c.json({ error: "validation", fields: { days: "Choose 7, 30 or 90 days." } }, 422);
      if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
      const { days } = query.data;
      const report = await inTenant(await c.var.db(), c.var.auth.tenantId, async (r) => {
        const source = await r.analytics.sources.get(id);
        if (!source) return undefined;
        const to = addDays(todayIn(source.timezone), -1);
        const from = addDays(to, -(days - 1));
        const prevFrom = addDays(from, -days);
        const current = await r.analytics.daily.report(id, from, to);
        // Compare only when the whole earlier period is stored; half a period would read as a false rise.
        const hasPrevious = !!source.oldestSyncedDate && source.oldestSyncedDate <= prevFrom;
        const previous = hasPrevious ? sum((await r.analytics.daily.report(id, prevFrom, addDays(from, -1), 1)).series) : null;
        const byDate = new Map(current.series.map((d) => [d.date, d]));
        const series = eachDay(from, to).map((date) => {
          const d = byDate.get(date);
          const synced = !!source.lastSyncedDate && !!source.oldestSyncedDate && date >= source.oldestSyncedDate && date <= source.lastSyncedDate;
          return { date, visitors: d?.visitors ?? 0, pageviews: d?.pageviews ?? 0, synced };
        });
        return {
          source: toSource(source),
          days,
          from,
          to,
          totals: sum(series),
          previous,
          series,
          top: { pages: current.top.page, referrers: current.top.referrer, devices: current.top.device, countries: current.top.country },
        } satisfies AnalyticsReport;
      });
      return report ? c.json<AnalyticsReport>(report) : c.json({ error: "not_found" }, 404);
    });
  },
};

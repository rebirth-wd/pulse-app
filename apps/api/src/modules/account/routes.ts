import { inTenant, type SiteConfigRow, type SiteWithKeys } from "@rebirth-wd/db";
import { CONTENT_IMAGE_MAX_BYTES, FormConfigUpdate, SiteFormConfig, type DashboardMe, type DashboardSite } from "@rebirth-wd/shared";
import { requireAdmin } from "../../lib/auth";
import { publicEntitlements, requireModule } from "../../lib/entitlements";
import { selfServe } from "../../lib/plans";
import { publishState } from "../../lib/publish";
import { siteConfigState } from "../../lib/site-config";
import type { Bindings, PulseModule } from "../../types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const toSite = (env: Bindings, s: SiteWithKeys, config?: SiteConfigRow): DashboardSite => ({
  id: s.id,
  name: s.name,
  keys: s.keys,
  allowedOrigins: s.allowedOrigins,
  privacyUrl: s.privacyUrl,
  formConfig: SiteFormConfig.parse(s.formConfig),
  siteConfig: siteConfigState(config),
  publishNow: publishState(env, s.keys).on,
  uploads: { enabled: !!env.CONTENT_BUCKET, maxBytes: CONTENT_IMAGE_MAX_BYTES },
});

/** Who am I, which business, which sites; org admins edit each site's enquiry form (D20). */
export const account: PulseModule = {
  name: "account",
  routes(app) {
    app.get("/dashboard/me", async (c) => {
      const { tenantId, role } = c.var.auth;
      const access = await c.var.entitlements();
      const entitlements = publicEntitlements(access);
      const me = await inTenant(await c.var.db(), tenantId, async (r) => {
        const t = await r.tenant.get();
        if (!t) return undefined;
        const configs = await r.siteData.configs();
        const sites = (await r.sites.list()).map((s) => toSite(c.env, s, configs.find((x) => x.siteId === s.id)));
        return { tenant: { id: t.id, name: t.name, hasNotifyEmail: t.notifyEmail.trim() !== "" }, role, sites, entitlements, features: access.features, selfServe: selfServe(c.env) };
      });
      return me ? c.json<DashboardMe>(me) : c.json({ error: "not_found" }, 404);
    });

    // The enquiry form belongs to the enquiry tracker.
    app.put("/dashboard/sites/:id/form-config", requireModule("enquiries"), requireAdmin, async (c) => {
      const id = c.req.param("id");
      if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
      const raw = await c.req.text();
      let json: unknown;
      try {
        json = raw.length <= 32 * 1024 ? JSON.parse(raw) : undefined;
      } catch {
        json = undefined;
      }
      const parsed = FormConfigUpdate.safeParse(json);
      if (!parsed.success) {
        // Keep the full path ("projects.1.priceMax") so the editor can point at the exact field.
        const fields: Record<string, string> = {};
        for (const i of parsed.error.issues) fields[i.path.join(".") || "_"] ??= i.message;
        return c.json({ error: "validation", fields }, 422);
      }
      const site = await inTenant(await c.var.db(), c.var.auth.tenantId, async (r) => {
        const updated = await r.sites.updateFormConfig(id, parsed.data);
        const row = updated ? (await r.sites.list()).find((s) => s.id === id) : undefined;
        return row ? toSite(c.env, row, await r.siteData.config(id)) : undefined;
      });
      return site ? c.json(site) : c.json({ error: "not_found" }, 404);
    });
  },
};

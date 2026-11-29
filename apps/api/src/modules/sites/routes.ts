import { addSite, AddSiteError, inTenant } from "@rebirth-wd/db";
import { PLANS, SiteCreate, SiteFormConfig, type DashboardSite } from "@rebirth-wd/shared";
import { requireAdmin } from "../../lib/auth";
import { makeSiteKey, STARTER_FORM, starterConsent } from "../../lib/starter";
import type { PulseModule } from "../../types";

/** The address as typed plus its www twin, so the widget works whichever one the site really serves on. */
export function originsFor(website: string): string[] {
  const u = new URL(website);
  const twin = u.hostname.startsWith("www.") ? u.hostname.slice(4) : `www.${u.hostname}`;
  // An IP address or a single-label host has no www twin.
  const hasTwin = u.hostname.includes(".") && !/^[\d.]+$|:/.test(u.hostname);
  return hasTwin ? [u.origin, `${u.protocol}//${twin}${u.port ? `:${u.port}` : ""}`] : [u.origin];
}

/**
 * "Add your website" (D42). A business that signed up on its own has no site and no site key, so the enquiry
 * tracker it pays for has nothing to listen to. An org admin gives the website address here and gets a site, a
 * public key and a starter enquiry form, then pastes the embed code shown in the dashboard.
 */
export const sites: PulseModule = {
  name: "sites",
  requires: "enquiries",
  routes(app) {
    app.post("/dashboard/sites", requireAdmin, async (c) => {
      const raw = await c.req.text();
      let json: unknown;
      try {
        json = raw.length <= 4 * 1024 ? JSON.parse(raw) : undefined;
      } catch {
        json = undefined;
      }
      const parsed = SiteCreate.safeParse(json);
      if (!parsed.success) {
        const fields: Record<string, string> = {};
        for (const i of parsed.error.issues) fields[i.path.join(".") || "_"] ??= i.message;
        return c.json({ error: "validation", fields }, 422);
      }
      const { tenantId, userId } = c.var.auth;
      const { plan } = await c.var.entitlements();
      const db = await c.var.db();
      const tenant = await inTenant(db, tenantId, (r) => r.tenant.get());
      if (!tenant) return c.json({ error: "not_found" }, 404);
      const allowedOrigins = originsFor(parsed.data.website);
      const name = parsed.data.name ?? tenant.name;
      // A random key can clash once in a blue moon: try a second one before giving up.
      for (let attempt = 0; ; attempt++) {
        try {
          const id = await addSite(db, {
            tenantId,
            userId,
            siteKey: makeSiteKey(name),
            name,
            allowedOrigins,
            privacyUrl: parsed.data.privacyUrl ?? `${allowedOrigins[0]}/privacy/`,
            consentText: starterConsent(tenant.name),
            formConfig: STARTER_FORM,
            notifyEmail: parsed.data.notifyEmail ?? null,
            maxSites: PLANS[plan].sites,
          });
          const site = await inTenant(db, tenantId, async (r) => (await r.sites.list()).find((s) => s.id === id));
          if (!site) return c.json({ error: "not_found" }, 404);
          return c.json<DashboardSite>(
            { id: site.id, name: site.name, keys: site.keys, allowedOrigins: site.allowedOrigins, privacyUrl: site.privacyUrl, formConfig: SiteFormConfig.parse(site.formConfig) },
            201,
          );
        } catch (e) {
          if (!(e instanceof AddSiteError)) throw e;
          if (e.code === "site_key_in_use" && attempt === 0) continue;
          if (e.code === "site_limit") return c.json({ error: "site_limit", limit: PLANS[plan].sites }, 409);
          if (e.code === "notify_email_required")
            return c.json({ error: "validation", fields: { notifyEmail: "Enter the email that should get new enquiries." } }, 422);
          if (e.code === "tenant_not_found") return c.json({ error: "not_found" }, 404);
          throw e;
        }
      }
    });
  },
};

import { findSiteKey, inTenant, type PgClient } from "@rebirth-wd/db";
import { SiteFormConfig, type ModuleKey, type WidgetConfig } from "@rebirth-wd/shared";

export interface LoadedSite {
  tenantId: string;
  siteId: string;
  allowedOrigins: string[];
  /** Modules the tenant's plan allows (D33). The widget and enquiry routes need `enquiries`. */
  modules: ModuleKey[];
  config: WidgetConfig;
}

/** Resolves a public site key to its site and widget config, under the tenant's RLS scope. */
export async function loadSite(client: PgClient, key: string): Promise<LoadedSite | null> {
  const ids = await findSiteKey(client, key);
  if (!ids) return null;
  const site = await inTenant(client, ids.tenantId, (r) => r.sites.get(ids.siteId));
  if (!site) return null;
  return {
    tenantId: ids.tenantId,
    siteId: ids.siteId,
    modules: ids.modules,
    allowedOrigins: site.allowedOrigins,
    config: {
      siteName: site.name,
      privacyUrl: site.privacyUrl,
      consentText: site.consentText,
      form: SiteFormConfig.parse(site.formConfig),
      turnstileSiteKey: site.turnstileSiteKey,
    },
  };
}

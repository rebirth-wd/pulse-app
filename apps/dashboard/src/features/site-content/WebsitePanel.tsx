import { ADDON_LABELS, LIVE_ADDONS, MODULE_KEYS, MODULE_LABELS, PulseApiError, siteModules, sortFeatures, type OperatorSiteConfig, type OperatorTenant } from "@rebirth-wd/shared";
import { useState } from "react";
import { useAsync, useExtraClients } from "../../lib/api";
import { formatDateTime } from "../../lib/format";
import { useToast } from "../../lib/toast";

const ERRORS: Record<string, string> = {
  config_not_found: "The website has no /pulse.config.json yet.",
  config_invalid: "The website's config file has a mistake in it. The message below says where.",
  config_too_large: "The website's config file is too big.",
  site_unreachable: "Pulse couldn't reach the website.",
  rate_limited: "Asked too often. Try again in a minute.",
};

/**
 * Operator console: what each of one business's websites told Pulse about itself (D67), read-only, and whether
 * "Publish now" is set up for it (D70). The dashboard that business sees is drawn from exactly this.
 */
export function WebsitePanel({ tenant: t, onClose }: { tenant: OperatorTenant; onClose(): void }) {
  const { operator } = useExtraClients();
  const toast = useToast();
  const loaded = useAsync(() => operator.siteConfigs(t.id), [t.id]);
  const [busy, setBusy] = useState<string | null>(null);

  async function check(site: OperatorSiteConfig) {
    setBusy(site.siteId);
    try {
      await operator.checkSite(t.id, site.siteId);
      toast(`Pulse has read ${site.name} again`);
    } catch (e) {
      toast((e instanceof PulseApiError && ERRORS[e.code]) || "That didn't work. Try again.");
    } finally {
      setBusy(null);
      loaded.reload();
    }
  }

  return (
    <div className="ds-card pulse-stack" data-testid="website-panel">
      <h3 className="ds-heading">Websites of {t.name}</h3>
      {loaded.error ? (
        <p className="ds-alert ds-alert--danger" role="alert">
          Couldn't load this business's websites. Try again.
        </p>
      ) : null}
      {loaded.loading && !loaded.data ? <p role="status">Loading websites…</p> : null}
      {loaded.data && loaded.data.sites.length === 0 ? <p className="ds-hint">This business has no website in Pulse yet.</p> : null}
      {loaded.data?.sites.map((site) => {
        const config = site.config;
        const modules = config ? siteModules(MODULE_KEYS, config) : [];
        const { addons, unknown } = sortFeatures(config?.features ?? []);
        return (
          <section key={site.siteId} className="pulse-stack" data-site-id={site.siteId} aria-label={site.name}>
            <div>
              <strong>{site.name}</strong>
              <div className="ds-hint">
                {site.allowedOrigins.join(", ") || "no address"} · {site.keys.join(", ") || "no site key"}
              </div>
            </div>
            {config ? (
              <dl className="pulse-stack">
                <div>
                  <dt>Lists the owner edits</dt>
                  <dd>{config.collections.length ? config.collections.map((c) => `${c.label.many} (${c.fields.map((f) => f.label).join(", ")})`).join("; ") : "None"}</dd>
                </div>
                <div>
                  <dt>Single values</dt>
                  <dd>{config.slots.length ? config.slots.map((f) => f.label).join(", ") : "None"}</dd>
                </div>
                <div>
                  <dt>Pulse tools the site uses</dt>
                  <dd>
                    {[
                      ...modules.map((m) => `${MODULE_LABELS[m]}${t.billing.modules.includes(m) ? "" : " (not in their plan)"}`),
                      ...addons.map((a) => `${ADDON_LABELS[a]}${LIVE_ADDONS.includes(a) ? "" : " (planned add-on)"}`),
                      ...unknown.map((u) => `${u} (unknown)`),
                    ].join(", ") || "None"}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="ds-hint">This website has not described itself yet, so its dashboard shows what the plan allows.</p>
            )}
            <p className="ds-hint">
              {site.syncedAt ? `Last read ${formatDateTime(site.syncedAt)}. ` : ""}
              {site.publishNow ? "Publish now is on for this site." : `Publish now is off. ${site.publishNote ?? ""}`}
            </p>
            {site.error ? (
              <p className="ds-alert ds-alert--danger" role="alert">
                The last read failed, so the setup from before is in use. {site.error}
              </p>
            ) : null}
            {site.keys.length ? (
              <div className="pulse-row">
                <button type="button" className="ds-action" disabled={busy !== null} onClick={() => void check(site)}>
                  {busy === site.siteId ? "Reading the website…" : "Check the website again"}
                  <span className="ds-visually-hidden"> for {site.name}</span>
                </button>
              </div>
            ) : null}
          </section>
        );
      })}
      <div className="pulse-row">
        <button type="button" className="ds-action" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  );
}

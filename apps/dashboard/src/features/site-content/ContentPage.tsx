import { useMe } from "../../lib/api";
import { Content } from "../content/Content";
import { configuredSite, SiteContent } from "./SiteContent";

/**
 * The Content page (D67). A website that described itself gets the screens its config asks for; a website that
 * has not keeps the fixed gallery, products and blog editor (D38).
 */
export function ContentPage() {
  const site = configuredSite(useMe().sites);
  return site && (site.siteConfig.config.collections.length > 0 || site.siteConfig.config.slots.length > 0) ? <SiteContent site={site} /> : <Content />;
}

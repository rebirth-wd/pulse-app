import type { SiteConfigRow } from "@rebirth-wd/db";
import { SiteConfig, type SiteConfigState } from "@rebirth-wd/shared";

/** A site's stored config as the API hands it on. A stored config this Pulse cannot read counts as none. */
export function siteConfigState(row: Pick<SiteConfigRow, "config" | "syncedAt" | "error"> | undefined): SiteConfigState {
  const parsed = row?.config == null ? undefined : SiteConfig.safeParse(row.config);
  return { config: parsed?.success ? parsed.data : null, syncedAt: row?.syncedAt?.toISOString() ?? null, error: row?.error ?? null };
}

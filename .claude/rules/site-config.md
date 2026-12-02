---
paths:
  - "packages/shared/src/site-config*"
  - "packages/db/src/site-data*"
  - "apps/api/src/modules/site-config/**"
  - "apps/api/src/modules/site-data/**"
  - "apps/api/src/lib/site-config.ts"
  - "apps/dashboard/src/features/site-content/**"
  - "apps/dashboard/src/features/addons.ts"
  - "apps/api/e2e/site-config.spec.ts"
---

# Site config (D67)

One platform, many sites: a client site describes itself in a small config file and the dashboard draws the screens it asks for. Never build a screen or a table for one client; if the generic parts cannot cover a need, it is an add-on.

- The contract is `SiteConfig` in `packages/shared/src/site-config.ts` (`version: 1`): `collections`, `slots`, `features`. A new field type is a value in `FIELD_TYPES`, a case in `checkOne()` and an input in the dashboard's `Field.tsx`. Changing the shape in a way old configs cannot be read is a new `version`, parsed alongside the old one.
- Sync is a pull with no secret: the site serves `/pulse.config.json`; `POST /v1/site-config/refresh?key=` (public, rate limited before the database) makes Pulse fetch it from the site's allowed origin. Never accept a config in a request body and never fetch any other path or follow a redirect (`modules/site-config/read.ts`). A failed read keeps the last good config and stores the reason in `site_configs.error`.
- What a dashboard shows = plan (with operator overrides) ∩ config: `siteModules()`. No config = the plan alone. This hides screens; the API's plan gating is unchanged.
- Entries and slots (`site_configs`, `site_entries`, `site_slots`, `packages/db/src/site-data.ts`) hold JSON values. Every write goes through `checkValues()` against the site's current config, and every read through `shapeValues()`, so a field the site never declared is neither stored nor returned. Values of a field the site later drops stay stored.
- `GET /v1/site-data?key=` is public: published entries and slots only, no ids, cached five minutes. Websites read it at build time or through a cache, never per page view (D9).
- Routes under `/dashboard/sites/:siteId/...` belong to the `content` plan module (`requires: "content"`). The site id is always checked inside the tenant's scope.
- Add-ons (`ADDON_KEYS`): a need the generic screens cannot cover (bookings, a product catalogue, a members area). Each is its own module folder in the API and the dashboard, built once, listed in `LIVE_ADDONS` when it ships, declared in a site's `features` and switched on per site. An add-on never changes another module.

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
- Dashboard: `features/site-content/` draws the Content page from the config (`ContentPage` picks it over the fixed D38 editor when a site has collections or slots). `Field.tsx` is the one place a field type becomes an input. The shell hides a registry page whose module the site does not use. No client's name, trade or field names appear in this code.
- E2E: `apps/api/e2e/site-config.spec.ts` reads `e2e/site/pulse.config.json` from the E2E host site through the real refresh route. The public data is cached five minutes per site key, so each test uses its own key.

## Publish now and the operator view (D70)

- `POST /v1/dashboard/sites/:siteId/publish` starts the site's own deploy workflow on GitHub (`lib/publish.ts`). Off until the site has a line in the var `PUBLISH_TARGETS` (`siteKey=owner/repo:workflow.yml[@ref]`) and the secret `PUBLISH_GITHUB_TOKEN` exists; `DashboardSite.publishNow` tells the dashboard whether to show the button. The target is the operator's to set: never read it from the site's config file, or one site could start another's rebuild.
- `GET /v1/site-data?fresh=1` skips the cache for a deploy; it shares `PUBLISH_LIMITER` (per site, before the database). Websites use it in their deploy only, never per page view.
- Operator console: `GET /v1/operator/tenants/:id/site-configs` (read-only, `pulse_op_site_configs`) and `POST /v1/operator/tenants/:id/sites/:siteId/config/refresh`, which does exactly what the public keyed refresh does. Screen: `features/site-content/WebsitePanel.tsx`, opened by "Website" on a business.
- Tests never reach GitHub: unit tests stub `fetch`, E2E points `PUBLISH_GITHUB_URL` at `e2e/mock-services.mjs` and only the site key `PUBLISH_SITE_KEY` has a target.

## Rich text, addresses and uploads (D73)

- `richtext` values are a document tree (`RichTextDoc`, `packages/shared/src/rich-text.ts`), never HTML. Every write goes through `checkRichText`, which keeps only the listed node and mark types with only their listed attributes. To let the editor do something new, add it there first (with a test that an unsafe value is refused), then to `RichText.tsx`, then to every website's renderer. A read does not walk the document again (`checkOne(..., stored)`), so nothing may write `site_entries.values` without `checkValues`.
- Websites render it with `richTextToHtml` or their own renderer that escapes every character. Never pass an owner's text through as HTML.
- `slug` is the last part of a page's address. The dashboard fills an empty one from the entry's title when it is saved and never changes it afterwards. Pulse does not check that it is unique: a website that builds pages from it must cope with a repeat.
- Uploads: `POST /v1/dashboard/sites/:siteId/images` and the public `GET /v1/site-media/:file`, sharing `lib/images.ts` and the `CONTENT_BUCKET` binding with the older content module (D38). No bucket = `uploads_off` and `DashboardSite.uploads.enabled` false: the dashboard then shows the address field only. The media route never opens the database.
- The editor (`features/site-content/RichText.tsx`, Tiptap) is loaded with `lazy()`: never import it, or anything from `@tiptap/*`, outside that file.
- The repository has no code formatter: never run one over existing files.

## Opening hours and slot groups (D73, stage 2)

- `hours` values are `HoursValue` (`packages/shared/src/hours.ts`): a week of `{ open, close }` or `null` (closed), plus dated `exceptions` (a public holiday, a short day). Times are the business's local time as `HH:MM`, dates `YYYY-MM-DD`. Every write goes through `checkHours`; a week with no open day and no dates is stored as empty.
- A website decides what a passed date means: Pulse keeps it until the owner removes it (40 at most). A site should leave out dates before the day it is built.
- `groups` in the config are headings for the slots; a slot names one with `group`. A slot with no group is shown first. A group is only a heading: slots are still stored and sent by key, so moving a slot between groups changes nothing in the data.
- Business details, page headings and per-page search titles are plain slots in groups, named by the website (`<page>_title`...). Pulse knows nothing about pages: never add a field type or a screen for one page of one site.
- `docs/SECTIONS.md` is the catalogue: a ready block for each section a site can switch on (business details, hours, banner, page text, SEO; blog, services, team, testimonials, FAQs, gallery, menu, specials, events, jobs, downloads). A new field type or limit is added there in the same change.
- The editor is `features/site-content/Hours.tsx`. A new structured field type follows the same path: a value type and `check…` in shared, a case in `checkOne()`, `toDraft`/`fromDrafts` and `Field.tsx`, and a browser test.

## Add-ons

A need the generic screens cannot cover (bookings, a product catalogue, a members area) is an add-on: built once, switched on per site. None is built yet (`ADDON_KEYS` are the planned ones, `LIVE_ADDONS` is empty; a site may already list one in `features` and its dashboard says "planned"). An add-on is a per-client feature (`.claude/rules/per-client-features.md`) that a site also declares. To build one:

1. Add its key to `FEATURE_KEYS` (shared and db, with the migration the feature rules ask for) and to `LIVE_ADDONS`. The operator's Features panel then switches it on per business, audited, off by default.
2. API: its own folder under `apps/api/src/modules/<key>/`, one line in `registry.ts`, routes guarded with `requireFeature("<key>")`, its own tables with RLS. It reads the site's config for its settings; it never changes another module.
3. Dashboard: its own folder under `apps/dashboard/src/features/<key>/` and its lines in `features/toggled.ts`.
4. It shows for a business only when the site lists it in `features` AND the operator switched it on AND the plan rules allow it. Off means nothing runs and nothing shows.

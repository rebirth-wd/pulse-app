---
paths:
  - "apps/api/src/modules/content/**"
  - "packages/db/src/content*"
  - "packages/shared/src/content.ts"
  - "apps/dashboard/src/features/content/**"
  - "apps/api/e2e/content.spec.ts"
---

# Site content (D38)

- `apps/api/src/modules/content/` (`routes.ts`, `images.ts`), `packages/db/src/content.ts`, contract in `packages/shared/src/content.ts`, SPA in `apps/dashboard/src/features/content/`. A new kind of content is a value in `CONTENT_KINDS` (shared and db), the kind check constraint, and labels in the SPA.
- Rules that span fields live in `contentProblems()` (shared) and are checked on the item as it would be after a change. Do not duplicate them in the SPA.
- Public reads (`GET /v1/content`, `/v1/content/media/:file`) return published rows only, never ids or drafts, and are cached 5 minutes per site key and kind. Websites read them at build time or through a cache, never per page view (D9).
- Uploads exist only when the R2 binding `CONTENT_BUCKET` is configured in `wrangler.jsonc`; without it the API answers `uploads_off` and the editor shows the address field only. The file type comes from the bytes (`sniffImage`); never accept SVG.
- Bodies are Markdown text. Pulse never turns them into HTML; the website's renderer must escape raw HTML.

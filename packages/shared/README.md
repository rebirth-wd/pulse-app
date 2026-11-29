# @rebirth-wd/shared

The Rebirth Pulse API contract: the only thing the widget, dashboard and API share.

- `@rebirth-wd/shared`: Zod schemas and types (`EnquiryCreate`, `WidgetConfig`, `SiteFormConfig`, `Journey`, `ApiError`), `estimateFor()`, `fieldErrors()`.
- `@rebirth-wd/shared/client`: a zod-free fetch client for browsers (`createPulseClient(baseUrl)`), plus the types.

Routes are versioned (`/v1/...`). Removing or renaming a field, tightening validation or changing a route's shape is a major release; additive optional fields are minor.

| Route | Purpose |
|---|---|
| `GET /v1/health` | `{ ok: true, version: "v1" }` |
| `GET /v1/widget/config?key=pk_...` | Site form config (projects with price bands, budgets, timings, consent text). Only for the site's allowed origins. Edge-cached 5 min. |
| `POST /v1/enquiries` | Body `EnquiryCreate` as JSON (`text/plain` is accepted, so browsers skip the CORS preflight). `201 EnquiryCreated`, `422 { error: "validation", fields }`, `403` for other origins or a failed Turnstile check. |
| `GET\|POST /v1/unsubscribe?t=...` | Signed one-click unsubscribe (Spam Act, RFC 8058). |

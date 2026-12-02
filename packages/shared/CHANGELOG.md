# @rebirth-wd/shared

## 0.6.0

### Minor Changes

- A business's own questions on the enquiry form (D69). `SiteFormConfig.questions` (`FormQuestion`: buttons or a drop-down, optional or compulsory, per project), `EnquiryCreate.answers`, `DashboardEnquiry.details`, `questionsFor` and `MAX_FORM_QUESTIONS`. The widget asks them after the project and sends the answers. The floating window's title follows what the visitor is doing ("Order supply only" during an order). All additive and optional.
- ae6c7e8: Site config (D67): `SiteConfig` (collections, slots, features), `defineSiteConfig`, `siteModules`, `checkValues`, `fetchSiteData` and the dashboard client's entry and slot calls. `DashboardSite.siteConfig` is new and optional.

## 0.5.0

### Minor Changes

- Two ways in, in a guided form that can float (D66).
  
  - `<pulse-enquiry items='[…]'>` takes supply-only order requests for the page's fixed price list beside quote requests; `path="supply"` or `path="quote"` settles which.
  - `<pulse-enquiry floating launcher="Get a quote">` opens the form in a modal window from any `data-pulse-open` link or the corner button.
  - `EnquiryCreate` accepts `kind: "supply"` with `item` and `itemPrice`; `SUPPLY_PROJECT` and `SUPPLY_PROJECT_LABEL` name the lead it becomes.
  - The contact step no longer says "Where should we send your price range?".

## 0.4.0

### Minor Changes

- 6f67493: The enquiry form keeps sellers out (D63). A business can make budget, timing, suburb and phone compulsory (`form.required`). The first question has a "Not a customer? I'm offering a product or service" link (`form.salesGate`, on by default): what it sends is stored with the new enquiry status `sales`, shown under "Sales pitches" and never alerted or counted. The widget sends `elapsedMs`; the API discards anything sent within 3 seconds. New zod-free exports: `isRequired`, `salesGateOn`, `REQUIRABLE_FIELDS`, `SALES_PROJECT`, `MIN_FILL_MS`. All additive.
- 71855a3: Plan features are data the operator edits (D62). Adds the operator contract for the plans-by-features grid (`PlanFeatures`, `PlanFeaturesRow`, `PlanFeaturesUpdate` and `planFeatures`, `savePlanFeatures`, `resetPlanFeatures` on the operator client), the public `PublicPlans` (`GET /v1/plans`), and the helpers `planSummary`, `sortModules` and `cheapestPlanIn`. `PLANS[id].modules` is now the default a plan starts from, not what a plan includes right now: read the API's plan list for that.
- 50839fd: "Report a problem" contract and client (D57): `ProblemReportCreate`, `ProblemReport`, `ProblemReportList`, `ProblemReportResolve`, `createSupportClient`. Also in this change, with no package behaviour: security workflow (CodeQL, package audit), uptime check, runbooks, SECURITY.md and security.txt (D56).

## 0.3.0

### Minor Changes

- 55f26d2: Add your website (D42): `SiteCreate` and `createSite()` for `POST /v1/dashboard/sites`, and `tenant.hasNotifyEmail` on `DashboardMe`.
- d03e912: AI drafts contract (D39): `AiStatus`, `AiDraftRequest`, `AiDraft`, `AI_DRAFT_KINDS`, and the dashboard client methods `aiStatus()` and `aiDraft()`. The module is built but switched off: `LIVE_MODULES` and the Pro plan are unchanged. Additive only.
- e9458f9: Website analytics contract (D37): `AnalyticsSource`, `AnalyticsSourceCreate`, `AnalyticsOverview`, `AnalyticsReport`, provider and time-zone lists, and dashboard client methods `analytics()`, `analyticsReport()`, `addAnalyticsSource()`, `syncAnalyticsSource()`, `removeAnalyticsSource()`. `LIVE_MODULES` now includes `analytics`. Additive only.
- dbe9bf3: Site content contract (D38): `ContentItem`, `ContentCreate`, `ContentUpdate`, `ContentList`, `PublicContent`, `contentProblems()`, `slugify()`, dashboard client methods `listContent()`, `createContent()`, `updateContent()`, `moveContent()`, `deleteContent()`, `uploadContentImage()`, and `fetchPublishedContent()` for websites. `LIVE_MODULES` now includes `content` and the Site plan is `available`. Additive only.
- b43b243: Add the sign-up plan step contract: `OnboardingPlans` (`GET /v1/onboarding/plans`), `ChosenPlan` and `OnboardingClient.plans()`.
- 780d15a: Operator (super-admin) contract: `/v1/operator/*` types and `createOperatorClient`, plus the "Link this business" request (`/v1/onboarding/link-request`, `createOnboardingClient`). Additive only.
- 8d313ec: Operator plan control: `OperatorTenant.billing` (`OperatorTenantPlan`), `SetPlanBody`, `SetModuleBody`, `ModuleOverrideMode`, and operator client `setPlan()` / `setModule()`. Additive only.
- 54f191c: Phase 1 features, each off for a business until the operator switches it on.
  
  - shared: `FeatureKey` and the contract for per-client feature toggles and settings, suggested replies, the response clock, sources, the consent banner (`ConsentConfig`, `ConsentRecord`) and SMS. `DashboardMe` gains optional `features`; `EnquiryCreate` gains optional `visitorConsent`. New `createConsentClient` and `createFeatureClient`. All additive.
  - pulse-widget: new `<pulse-consent>` element (`definePulseConsent`, `getConsent`, the `pulse:consent` event). With the banner on, the widget stores nothing optional until the visitor chooses: "Cookies" covers how they found the site and a half-finished enquiry, "Website tracking" covers pages viewed. Pages without `<pulse-consent>`, or with the banner off, behave exactly as before.
- 1e41211: Plans and billing contract: plan catalogue (`PLANS`, `LIVE_MODULES`, module keys), `Entitlements` (also on `DashboardMe.entitlements`), `ModuleLocked` (402), `BillingOverview`, `CheckoutRequest`, `BillingRedirect`, `StartFreeRequest`; dashboard client `billing()`, `checkout()`, `billingPortal()`; onboarding client `startFree()`; `PulseApiError.module`. Additive only.

## 0.2.0

### Minor Changes

- c50bbcd: Dashboard contract (additive): `DashboardEnquiry`, `DashboardEnquiryDetail`, `EnquiryList`, `EnquiryListQuery`, `EnquiryUpdate`, `NoteCreate`, `DashboardSummary`, `DashboardMe`, `DashboardSite`, `FormConfigUpdate`, `InboxView`, `OrgRole`, and `createDashboardClient()` for the authenticated `/v1/dashboard/*` routes.

## 0.1.0

### Minor Changes

- 4aeeefa: First public release of the v1 API contract: `EnquiryCreate`, `EnquiryCreated`, `WidgetConfig`, `SiteFormConfig`, `Journey`, `ApiError`, `estimateFor()`, `fieldErrors()`, and a zod-free browser client at `@rebirth-wd/shared/client`.

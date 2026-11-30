---
"@rebirth-wd/shared": minor
"@rebirth-wd/pulse-widget": minor
---

Phase 1 features, each off for a business until the operator switches it on.

- shared: `FeatureKey` and the contract for per-client feature toggles and settings, suggested replies, the response clock, sources, the consent banner (`ConsentConfig`, `ConsentRecord`) and SMS. `DashboardMe` gains optional `features`; `EnquiryCreate` gains optional `visitorConsent`. New `createConsentClient` and `createFeatureClient`. All additive.
- pulse-widget: new `<pulse-consent>` element (`definePulseConsent`, `getConsent`, the `pulse:consent` event). With the banner on, the widget stores nothing optional until the visitor chooses: "Cookies" covers how they found the site and a half-finished enquiry, "Website tracking" covers pages viewed. Pages without `<pulse-consent>`, or with the banner off, behave exactly as before.

# @rebirth-wd/pulse-widget

## 0.2.0

### Minor Changes

- 54f191c: Phase 1 features, each off for a business until the operator switches it on.
  
  - shared: `FeatureKey` and the contract for per-client feature toggles and settings, suggested replies, the response clock, sources, the consent banner (`ConsentConfig`, `ConsentRecord`) and SMS. `DashboardMe` gains optional `features`; `EnquiryCreate` gains optional `visitorConsent`. New `createConsentClient` and `createFeatureClient`. All additive.
  - pulse-widget: new `<pulse-consent>` element (`definePulseConsent`, `getConsent`, the `pulse:consent` event). With the banner on, the widget stores nothing optional until the visitor chooses: "Cookies" covers how they found the site and a half-finished enquiry, "Website tracking" covers pages viewed. Pages without `<pulse-consent>`, or with the banner off, behave exactly as before.

### Patch Changes

- Updated dependencies [55f26d2]
- Updated dependencies [d03e912]
- Updated dependencies [e9458f9]
- Updated dependencies [dbe9bf3]
- Updated dependencies [b43b243]
- Updated dependencies [780d15a]
- Updated dependencies [8d313ec]
- Updated dependencies [54f191c]
- Updated dependencies [1e41211]
  - @rebirth-wd/shared@0.3.0

## 0.1.1

### Patch Changes

- Updated dependencies [c50bbcd]
  - @rebirth-wd/shared@0.2.0

## 0.1.0

### Minor Changes

- 4aeeefa: First public release of `<pulse-enquiry>`: one-question-per-screen enquiry flow with a ballpark price range, editable answer chips, answers saved between visits, local-only journey tracking, Turnstile support, and the site's own form as fallback. Also served from the API Worker at `/widget/v1/pulse.js`.

### Patch Changes

- Updated dependencies [4aeeefa]
  - @rebirth-wd/shared@0.1.0

# @rebirth-wd/pulse-widget

## 0.6.0

### Minor Changes

- A business's own questions on the enquiry form (D69). `SiteFormConfig.questions` (`FormQuestion`: buttons or a drop-down, optional or compulsory, per project), `EnquiryCreate.answers`, `DashboardEnquiry.details`, `questionsFor` and `MAX_FORM_QUESTIONS`. The widget asks them after the project and sends the answers. The floating window's title follows what the visitor is doing ("Order supply only" during an order). All additive and optional.

### Patch Changes

- Updated dependencies
- Updated dependencies [ae6c7e8]
  - @rebirth-wd/shared@0.6.0

## 0.5.0

### Minor Changes

- Rebirth design system (D68) replaces Subtropic.
  
  **design-system (breaking for anyone relying on the old look, class names unchanged):** token values now come from the Rebirth Design System canvas: a dark Midnight page, white text, tinted-glass cards, solid white 12px buttons with a spinning hover glow, uppercase Oxanium headings and DM Sans text. New tokens: `--ds-color-accent-text`, `--ds-color-cta-hover`, `--ds-heading-weight`, `--ds-heading-transform`, `--ds-heading-tracking`, `--ds-weight-regular`, `--ds-weight-strong`, `--ds-radius-slab`, `--ds-glass-*`, `--ds-glow-*`, `--ds-canvas`. `--ds-color-accent` is now a fill only; use `--ds-color-accent-text` to colour text. Shadows are `none`. Fonts to self-host are now Oxanium and DM Sans. The dashboard lead card is styled as `li.ds-lead`, so `<p class="ds-lead">` is an intro paragraph again.
  
  **pulse-widget:** the enquiry form and the consent banner use the Rebirth look when the page has no design system (dark glass card, white text, white 12px button). Pages that load the design system are unaffected: they still take every colour from its tokens.

## 0.4.0

### Minor Changes

- Two ways in, in a guided form that can float (D66).
  
  - `<pulse-enquiry items='[…]'>` takes supply-only order requests for the page's fixed price list beside quote requests; `path="supply"` or `path="quote"` settles which.
  - `<pulse-enquiry floating launcher="Get a quote">` opens the form in a modal window from any `data-pulse-open` link or the corner button.
  - `EnquiryCreate` accepts `kind: "supply"` with `item` and `itemPrice`; `SUPPLY_PROJECT` and `SUPPLY_PROJECT_LABEL` name the lead it becomes.
  - The contact step no longer says "Where should we send your price range?".

### Patch Changes

- Updated dependencies
  - @rebirth-wd/shared@0.5.0

## 0.3.0

### Minor Changes

- 6f67493: The enquiry form keeps sellers out (D63). A business can make budget, timing, suburb and phone compulsory (`form.required`). The first question has a "Not a customer? I'm offering a product or service" link (`form.salesGate`, on by default): what it sends is stored with the new enquiry status `sales`, shown under "Sales pitches" and never alerted or counted. The widget sends `elapsedMs`; the API discards anything sent within 3 seconds. New zod-free exports: `isRequired`, `salesGateOn`, `REQUIRABLE_FIELDS`, `SALES_PROJECT`, `MIN_FILL_MS`. All additive.

### Patch Changes

- 2981b5b: The default API address is now `https://pulse-app-api.alexharris0079.workers.dev`: the Cloudflare Workers were renamed after the repos (D60). Sites that pass `api-base` are not affected.
- Updated dependencies [6f67493]
- Updated dependencies [71855a3]
- Updated dependencies [50839fd]
  - @rebirth-wd/shared@0.4.0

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

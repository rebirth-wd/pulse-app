# @rebirth-wd/pulse-widget

`<pulse-enquiry>`: the Rebirth Pulse enquiry widget (one question per screen, ballpark price range, answers saved between visits).

Put your site's own plain HTML form inside the element. It is what visitors see without JavaScript, while the widget loads, and if the Pulse API is unreachable, so an enquiry is never lost.

```html
<pulse-enquiry site-key="pk_yoursite_key">
  <form method="post" action="/api/contact">…your fallback form…</form>
</pulse-enquiry>
```

## With a bundler (Astro, Vite)

```js
import { definePulseEnquiry, trackJourney } from "@rebirth-wd/pulse-widget";
trackJourney();          // every page: records the visit in localStorage only, no network
definePulseEnquiry();    // registers <pulse-enquiry>
```

Set `api-base` on the element to point at a non-default API.

## From the CDN (no build step)

```html
<script type="module" src="https://pulse-app-api.alexharris0079.workers.dev/widget/v1/pulse.js"></script>
```

`/widget/v1/pulse.js` follows the latest v1 release (5-minute cache); `/widget/<version>/pulse.js` is immutable.

## Consent banner (`<pulse-consent>`)

Optional, and it shows only when the business has the consent banner switched on in Pulse. Otherwise it renders nothing and the page behaves as before.

```html
<pulse-consent site-key="pk_yoursite_key"></pulse-consent>
<a href="#" data-pulse-consent hidden>Privacy choices</a>
```

With a bundler, call `definePulseConsent()` before `trackJourney()` and `definePulseEnquiry()`. The CDN build registers it already.

- Two choices, both off until the visitor turns them on: **Cookies** (remember on this device how they found the site and a half-finished enquiry) and **Website tracking** (record pages viewed, used to personalise follow-ups).
- Until the visitor chooses, the widget stores nothing optional in the browser.
- The choice is kept per site for 12 months, logged by Pulse with a timestamp, and announced as a `pulse:consent` document event (`detail: { cookies, tracking, action, fresh }`). Use it, or `getConsent(siteKey)`, to hold back your own optional scripts.
- Any element with `data-pulse-consent` reopens the banner. Give it `hidden`; it is revealed when the banner is on.

## Behaviour

- Open Shadow DOM. Brand comes from the design-system `--ds-*` variables on the page; Rebirth defaults otherwise (a dark glass card with white text and a white button, D66).
- Config loads only when the element nears the viewport. Add `eager` to load at once.
- Journey (landing page, referrer, UTM, pages, device) stays in the visitor's browser and is sent once, with the enquiry. Say so in your privacy policy.
- Respects `prefers-reduced-motion`. Keyboard and screen-reader tested with axe (WCAG 2.2 AA).
- Keeping sellers out (set per site in the dashboard, Settings): the business chooses which of budget, timing, suburb and phone are compulsory, and the first question has a "Not a customer? I'm offering a product or service" link. What comes through that link is filed under "Sales pitches" in the dashboard: no alert to the business and no reply to the sender.
- Sends how long the form was open. Pulse thanks and discards anything sent within 3 seconds, as it does a filled honeypot.
- Fires `pulse:submitted` (`detail: { id, estimate }`) on success.
- Turnstile renders in a light-DOM `slot="turnstile"` when the site has a Turnstile key.

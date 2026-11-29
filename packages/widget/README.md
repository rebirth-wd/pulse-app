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
<script type="module" src="https://rebirth-pulse-api.alexharris0079.workers.dev/widget/v1/pulse.js"></script>
```

`/widget/v1/pulse.js` follows the latest v1 release (5-minute cache); `/widget/<version>/pulse.js` is immutable.

## Behaviour

- Open Shadow DOM. Brand comes from the design-system `--ds-*` variables on the page; Subtropic defaults otherwise.
- Config loads only when the element nears the viewport. Add `eager` to load at once.
- Journey (landing page, referrer, UTM, pages, device) stays in the visitor's browser and is sent once, with the enquiry. Say so in your privacy policy.
- Respects `prefers-reduced-motion`. Keyboard and screen-reader tested with axe (WCAG 2.2 AA).
- Fires `pulse:submitted` (`detail: { id, estimate }`) on success.
- Turnstile renders in a light-DOM `slot="turnstile"` when the site has a Turnstile key.

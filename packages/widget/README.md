# @rebirth-wd/pulse-widget

`<pulse-enquiry>`: the Rebirth Pulse enquiry widget (a guided form: one question per screen, answered with buttons, saved between visits; in the page or in a floating window).

Put your site's own plain HTML form inside the element. It is what visitors see without JavaScript, while the widget loads, and if the Pulse API is unreachable, so an enquiry is never lost.

```html
<pulse-enquiry site-key="pk_yoursite_key">
  <form method="post" action="/api/contact">…your fallback form…</form>
</pulse-enquiry>
```

## Two ways in: a quote, or a supply-only order

Without anything else the form takes quote requests: the visitor says what the job is and the business prices it.

Give it the page's fixed price list and it also takes supply-only orders (buy a listed item, fit it yourself). The first question is then "How can we help?": get a quote, or order supply only. Nothing is charged; the business confirms stock, delivery and payment by hand.

```html
<pulse-enquiry site-key="pk_yoursite_key" items='[{"value":"base-600","label":"600 mm base cabinet","price":389}]'>…</pulse-enquiry>
```

- `items`: JSON list of `{ value, label, price }`, price in whole dollars. The price list is the website's own; Pulse stores the item and price the visitor picked on the lead.
- `path="supply"` or `path="quote"`: skip the first question, for a page that is about one of them.
- `?item=<value>` or `?project=<value>` in the address answers that question for the visitor.
- In the dashboard a lead says which it asked for: a quote, or a supply-only order with its listed price.

## Floating window

```html
<a href="/get-a-quote/" data-pulse-open>Get a quote</a>
<a href="/supply-only/" data-pulse-open="supply" data-pulse-item="base-600">Order this</a>
<pulse-enquiry site-key="pk_yoursite_key" floating launcher="Get a quote" fallback-href="/get-a-quote/" items="…"></pulse-enquiry>
```

- `floating`: the form opens in a window over the page (a modal `<dialog>`: focus stays inside, Esc and "Close" shut it, full screen on a phone). Put one on each page, once.
- Any element with `data-pulse-open` opens it. `data-pulse-open="quote"` or `"supply"` picks the path; `data-pulse-project` and `data-pulse-item` answer the next question. `element.open({ path, project, item })` does the same from a script.
- `launcher="…"`: adds a button fixed to the bottom corner with that label. Leave it off for no button. Move or hide it from the page's own CSS with `pulse-enquiry::part(launcher)`, for example to keep it clear of a bottom bar on phones.
- Give every opener a real `href` to a page that has the form in it. That is where the visitor goes without JavaScript, on a click that opens a new tab, and when Pulse cannot be reached (`fallback-href` does the same for the corner button).
- Nothing is fetched from Pulse until the window is first opened.

## The business's own questions

A business can add up to 8 questions of its own in the dashboard (Settings, "Your own questions"): each is a
choice from its own list, shown as buttons or as a drop-down, optional or compulsory, for every project or only
some. The widget asks them straight after the project, one per screen, and sends the answers as
`answers: { "<question id>": "<answer>" }`. The API keeps only answers that are on the question's list, stores
them with the lead as they were worded, and refuses an enquiry that leaves a compulsory one out. They are not
asked on a supply-only order or a sales pitch.

A site's own fallback form does not know these questions. If one is compulsory, give the fallback a matching
`<select name="answers[<question id>]">` and pass `answers` on, or its enquiries will be refused by Pulse.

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

- Open Shadow DOM. Brand comes from the design-system `--ds-*` variables on the page; Rebirth defaults otherwise (a dark glass card with white text and a white button, D68).
- Config loads only when the element nears the viewport. Add `eager` to load at once.
- Journey (landing page, referrer, UTM, pages, device) stays in the visitor's browser and is sent once, with the enquiry. Say so in your privacy policy.
- Respects `prefers-reduced-motion`. Keyboard and screen-reader tested with axe (WCAG 2.2 AA).
- Keeping sellers out (set per site in the dashboard, Settings): the business chooses which of budget, timing, suburb and phone are compulsory (a budget question is asked only if the business lists budgets; a new business has none), and the first question has a "Not a customer? I'm offering a product or service" link. What comes through that link is filed under "Sales pitches" in the dashboard: no alert to the business and no reply to the sender.
- Sends how long the form was open. Pulse thanks and discards anything sent within 3 seconds, as it does a filled honeypot.
- Fires `pulse:submitted` (`detail: { id, estimate }`) on success.
- Turnstile renders in a light-DOM `slot="turnstile"` when the site has a Turnstile key.

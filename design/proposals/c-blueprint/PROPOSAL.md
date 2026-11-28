# C · Blueprint

**Personality:** Precision craft: ink-blue drawings, measured lines and tape-measure yellow.

Mockup: [`mockup.html`](./mockup.html) · Tokens: [`tokens.json`](./tokens.json) · Contrast: [`../contrast-report.md`](../contrast-report.md)

## Who it's for
Detail-driven owners (often engineers, architects, investors) who want proof of process: dimensions, specs, fixed prices.

## Design tokens
| Group | Values |
|---|---|
| Colour, site (dark-first) | bg `#0D1724` ink · surface `#13202F` · text `#E9EEF4` vellum (15.4:1) · muted `#A3B3C5` (8.4:1) · accent/CTA `#F4C542` tape yellow (11.1:1; ink label on yellow) · line `#3E6A9E` for grid and drawing strokes only |
| Colour, Pulse | bg `#0A111B` · text `#E6ECF3` · accent `#8EC3FF` (10.3:1) · CTA yellow |
| Status | new `#9CCBFF` on `#14304F` · quoted `#FFC27A` on `#3A2A12` · won `#7BE0AE` on `#123326` · overdue/error `#FF9A8F` on `#3D1C1A` |
| Type | Display **Archivo** at expanded width (112 to 125%), uppercase · body **IBM Plex Sans** · dimensions, IDs and money **IBM Plex Mono**. Scale 1.2 from 16px: 13.3 / 16 / 19.2 / 23 / 27.6 / 33 / 40 / hero clamp to 57px. |
| Spacing | 4 · 8 · 12 · 16 · 24 · 32 · 40 · 56 · 72 · 96 px, on a visible 32px drafting grid |
| Radius | 0 / 2 / 3 / 6. Square corners throughout. |
| Shadow | hairline outlines in line-blue instead of soft shadows; yellow outline for the active object |
| Motion | standard `cubic-bezier(0.2,0,0,1)` · draw `cubic-bezier(0.65,0,0.35,1)` · 100 / 180 / 700 ms · fast mechanical UI, plus one signature: the hero plan draws itself in (stroke-dashoffset). Reduced motion shows the finished drawing. |

Note: dark-first for the site and Pulse. A light variant (vellum background, ink text) would be needed for printable quotes and emails.

## Navigation concept
- **Search is always visible in the header** (not hidden behind an icon): type `/` from anywhere, results drop down (services, projects, costs, suburbs).
- Mono-type nav with an outlined current page, like a drawing register.
- Hero room picker shows **typical room size and build time** for each room (e.g. "typ. 3.6 × 4.2 m · 6–8 wks"), which pre-answers the commonest question.
- Title-block metadata (project, scale, budget, weeks on site) under each project image.

## Enquiry flow concept
**Single-screen spec sheet. Fewest clicks of the three.**
- Six numbered rows: Room, Scope, Budget, Start (segmented controls), Location, Contact (fields). Everything visible; no "Next" buttons.
- A sticky **"Your spec" summary** fills in live with a completeness meter ("4/6") and one button: "Send spec for a fixed quote".
- Tapping a room in the hero preselects row 1 and focuses row 2.
- Same validation, autosave, honeypot and consent as A and B.
- Trade-off: research favours multi-step for 6+ fields. This compensates with the live summary, but it should be A/B tested against a stepped version.

## Pulse dashboard concept
**Dense table with a Stripe-style filter language.**
- Query bar: `status:new,contacted`, `overdue:yes`, `value:>60000`, `job:kitchen`, `suburb:paddington`, plus free text. Saved filters as one-click chips. Every filter is a URL in the real app.
- Columns: ID, lead, job, suburb, value (tabular mono), status, age, actions. Overdue rows get a red edge and red age.
- A live tally: leads shown, pipeline value, number over 24 h.
- Keys: `J`/`K`, `C`, `Q`, `W`, `/`. Built for owners who process 20+ leads a week.

## Strengths and risks
- Most distinctive, and the dashboard is the fastest for power users. Very on-brand for "fixed price, no surprises".
- Risk: dark, technical sites can feel cold to some homeowners and suit fewer niches when we clone the template. Dense table needs a card fallback on phones.

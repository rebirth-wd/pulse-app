# Phase 2: Design proposals

> **Decision (2026-11-29): Alex picked B · Subtropic.** See `DECISIONS.md` D-002. The recommendation below is kept for the record.

Three directions for the demo client site (fictional premium kitchen and bathroom renovator in Brisbane, "Calder & Vale") and the Rebirth Pulse dashboard. **Alex picks one, or a mix.** The pick becomes `packages/design-system`.

| | A · Benchtop | B · Subtropic | C · Blueprint |
|---|---|---|---|
| Personality | Quiet architectural luxury | Bright Brisbane optimism | Precision craft, technical |
| Palette | Honed stone, basalt, brass | Jacaranda, eucalypt, poinciana | Ink blue, vellum, tape yellow (dark) |
| Type | Bodoni Moda / Karla / JetBrains Mono | Bricolage Grotesque / Figtree | Archivo Expanded / IBM Plex Sans + Mono |
| Shape | 2px corners, hairlines | Pills, 22 to 32px tiles | Square, outlined, drafting grid |
| Motion | Slow fades, no bounce | Springy pops | Fast and mechanical, one line-draw |
| Navigation | Shrinking sticky header, popover menu | Floating pill nav, `Cmd+K` palette, mobile dock | Always-visible `/` search, mono nav |
| Enquiry | 4 labelled stages | 5 one-question screens + ballpark price | 1-screen spec sheet + live summary |
| Pulse | Two-pane inbox + detail | Card list + Today tiles + inline actions | Dense table + `status:new value:>60000` filters |
| Best for | $40k to $120k jobs, portfolio-led | First-time renovators, mobile | Detail-driven buyers, power users |
| Re-brand effort | Low (swap display face + accent) | Medium (personality is in shapes/motion) | Medium (dark-first suits fewer niches) |

Each folder has `PROPOSAL.md` (tokens, navigation, enquiry, dashboard), `tokens.json` and `mockup.html` (hero + interactive enquiry + interactive lead list).

## Contrast (WCAG 2.2 AA)
`node design/proposals/check-contrast.mjs` checks 20 foreground/background pairs per theme layer (site and Pulse) in every direction: text at 4.5:1, input borders and focus rings at 3:1. **All 120 pairs pass.** Full table: [`contrast-report.md`](./contrast-report.md). Decorative colours (A brass `#C9A45C`, C line `#3E6A9E`) are excluded because they are never used for text or control boundaries.

## Viewing the mockups
Open `design/proposals/index.html` in a browser (no build step, fonts from Google Fonts). Everything shared lives in `shared/mockup.js`. The mockups are plain HTML/CSS with no framework, so they port directly into Astro 7 components and the Vite + React dashboard.

All three use the techniques approved in RESEARCH.md §5: same-document view transitions for enquiry steps, scroll-driven header (A), `popover` and `<dialog>`, container queries in the enquiry panel, `:user-invalid` inline validation, `autocomplete`/`inputmode`/`enterkeyhint`, `prefers-reduced-motion` guards, and `localStorage` progress saving.

## Recommendation
**A · Benchtop as the base, with two borrowed pieces:**
1. **From B: the ballpark price range** shown before the contact step. It gives the visitor something back before asking for a phone number. Keep A's 4 labelled stages; add the range as a line in stage 4.
2. **From C: the filter language and saved filters** in Pulse (`status:`, `overdue:yes`, `value:>`), added to A's two-pane inbox search box.

Why: the demo has to make owners of high-value businesses want it, and A reads as the most premium and trustworthy for $40k+ jobs. It is also the easiest to re-brand per client (one display font and one accent change the feel), which matters because every future client site is cloned from it. A's light Pulse palette also works for system emails without a second variant. B's ballpark range needs a small per-tenant price-band setting in Pulse, so it adds a little V1 scope.

If you want a bolder demo that stands out in sales calls, C is the strongest alternative; B is the best fit only if the target client is volume trades rather than premium renovators.

Mockup content is fictional (business, people, licence number, prices). Phone numbers use ACMA's reserved fictitious ranges.

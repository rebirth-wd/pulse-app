# A · Benchtop

**Personality:** Quiet architectural luxury: honed stone, basalt and a thread of brushed brass.

Mockup: [`mockup.html`](./mockup.html) · Tokens: [`tokens.json`](./tokens.json) · Contrast: [`../contrast-report.md`](../contrast-report.md)

## Who it's for
Owners spending $40k to $120k on a kitchen or bathroom who compare builders by portfolio and trust. The site should feel like a design studio's portfolio, not a trade listing.

## Design tokens
| Group | Values |
|---|---|
| Colour, site | bg `#F1F2EE` honed stone · surface `#FFFFFF` · text `#1B2320` basalt (14.3:1) · muted `#4F5954` (6.5:1) · link/accent `#74561C` deep brass (6.0:1) · CTA `#1F2B26` with `#F6F4EC` label · brass `#C9A45C` for hairlines and decoration only (fails as text, never used for text) |
| Colour, Pulse | bg `#F6F6F3` · text `#161D1A` · accent/CTA `#276150` eucalypt (white label passes AA) |
| Status | new `#24506F` on `#DCE8F1` · contacted neutral · quoted `#7A4A00` on `#F6E7C8` · won `#22593A` on `#DCEBDF` · overdue/error `#9A2B22` on `#F6DEDA` |
| Type | Display **Bodoni Moda** (high-contrast serif, optical sizes) · body/UI **Karla** · data **JetBrains Mono**. Pulse uses Karla only. Scale 1.25 from 16px: 12.8 / 16 / 20 / 25 / 31 / 39 / 49 / hero clamp to 76px. Line-height 1.08 display, 1.6 body. |
| Spacing | 4 · 8 · 12 · 16 · 24 · 32 · 48 · 64 · 96 · 144 px. Sections breathe at 64 to 96. |
| Radius | 0 / 2 / 4 / 8 / pill. Mostly 2px: crisp, like a stone edge. |
| Shadow | 1: hairline lift · 2: card `0 6px 24px -8px` · 3: hero and dashboard `0 24px 64px -24px`, all basalt-tinted |
| Motion | standard `cubic-bezier(0.2,0,0,1)`, emphasis `cubic-bezier(0.3,0,0,1)` · 140 / 260 / 520 ms · slow fades and 8px rises, no bounce · all off under `prefers-reduced-motion: reduce` |

## Navigation concept
- **Shrinking sticky header** driven by a scroll timeline (`animation-timeline: scroll()` inside `@supports`, static fallback). Logo, five links, phone number, and one persistent dark "Start your project" button.
- **Mobile menu is a native `popover`**: large serif links, no JS framework.
- **Progressive entry points**: the hero asks "What are we renovating?" with four room buttons. Tapping one answers stage 1 of the enquiry and scrolls to stage 2. Service pages repeat the same row with that room preselected.
- **Cross-document view transitions** between pages (Chrome and Safari; Firefox gets normal navigation).

## Enquiry flow concept
Four labelled stages: **Project · Scope · Location · Contact** ("Step 2 of 4" stays visible on phones).
1. Project: room cards; choosing one auto-advances.
2. Scope: budget band and start window on one screen.
3. Location: suburb and postcode with `autocomplete` and `inputmode`.
4. Contact: name, mobile, email with autofill, plus Privacy Act consent wording and a hidden honeypot.
- Past stages are clickable, future stages are not. Inline errors appear only after interaction (`:user-invalid`). Progress saves to `localStorage` per site key. Step changes use same-document view transitions.
- From the hero: 1 tap, 2 taps, 2 fields, 3 fields with autofill, send.

## Pulse dashboard concept
**Two-pane inbox.** Left: leads with status tabs (Needs action, New, Contacted, Quoted, All). Right: the selected lead's facts, journey ("how they found you") and quick actions.
- Triage in seconds: `J`/`K` move, `C` contacted, `Q` quoted, `W` won, `/` search. A toast confirms every change.
- Leads over 24 h without contact get a red "Over 24h" badge (same rule as the cron follow-up).
- The primary action is a big green Call button with the number shown as text.
- On phones the panes stack; the detail opens below the list.

## Strengths and risks
- Strongest "premium" signal for high-value jobs, and it re-skins cleanly: swap the display face and accent for another client.
- Risk: serif display plus muted palette can read as cold if photography is weak. Needs good project photos.

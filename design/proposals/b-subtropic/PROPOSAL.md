# B · Subtropic

**Personality:** Bright Brisbane optimism: jacaranda, eucalypt and poinciana, rounded and playful.

Mockup: [`mockup.html`](./mockup.html) · Tokens: [`tokens.json`](./tokens.json) · Contrast: [`../contrast-report.md`](../contrast-report.md)

## Who it's for
Families renovating their first kitchen or bathroom who want it to feel easy and fun. Friendly over formal.

## Design tokens
| Group | Values |
|---|---|
| Colour, site | bg `#FAF9FD` · text `#1E1A2B` (16.2:1) · muted `#575170` · accent `#5E3BA8` jacaranda (7.5:1) · eucalypt `#1F6B55` (6.1:1) · CTA `#B93A26` poinciana with white label (5.7:1) |
| Colour, Pulse | bg `#F5F4FA` · text `#1B1730` · accent/CTA `#4F33A3` (8.2:1) |
| Status | new `#4A2E8F` on `#E8E0F8` · quoted `#7A4600` on `#FCE9C9` · won `#1A5C48` on `#D7EFE6` · overdue/error `#A12A1A` on `#FBE0DA` |
| Type | Display **Bricolage Grotesque** (heavy, tight tracking) · body/UI **Figtree**. Scale 1.333 from 17px: 13.6 / 17 / 22.7 / 30 / 40 / 53 / hero clamp to 67px. |
| Spacing | 4 · 8 · 12 · 16 · 20 · 28 · 40 · 56 · 80 · 112 px |
| Radius | 8 / 14 / 22 / 32 / pill. Pills for every button and chip, 32px for tiles. |
| Shadow | 1: soft ink · 2: jacaranda-tinted glow `0 10px 30px -10px` · 3: deep drop for overlays |
| Motion | standard `cubic-bezier(0.2,0,0,1)` · spring `linear(0, 0.35 12%, 0.82 28%, 1.04 42%, 1.02 55%, 1)` · 120 / 220 / 420 ms · chips and cards pop with the spring · reduced motion removes all transitions |

## Navigation concept
- **Floating pill nav** that stays sticky with a blurred background.
- **Command palette (`Cmd/Ctrl+K`)** labelled "Rooms, suburbs, prices": native `<dialog>` searching services, projects, FAQs ("How much does a bathroom cost?") and suburbs covered.
- **Mobile bottom dock** with Search and "Get a price range", always in thumb reach.
- Bento hero with a review quote tile, so social proof is above the fold.

## Enquiry flow concept
**Conversational, one question per screen, five screens.**
1. What's the project? (tap, auto-advance)
2. Budget (tap, auto-advance)
3. Start time (tap, auto-advance)
4. Suburb (one field), with a reassurance line about typical duration
5. Contact, shown with a **ballpark price range** from similar past jobs before asking for details
- Answers stack as editable chips at the top, so changing one is one tap. Dot progress plus "2 of 5".
- Saves to `localStorage`. Autofill, `enterkeyhint`, honeypot, consent wording.
- The ballpark range needs per-tenant price bands in Pulse (simple config, no ML). Flag: this adds a small feature to V1 scope.

## Pulse dashboard concept
**Card list with a Today summary.**
- Top: three tiles (new leads, waiting over 24 h in red, open pipeline value).
- Segmented filters: To do, New, Contacted, Quoted, Won. Empty state: "Inbox zero. Nice work."
- Each card shows avatar initials (red dot if overdue), job, suburb, budget, timing, and inline **Call / Contacted / Quoted** buttons. No detail view needed for the common case.
- Same keys: `J`/`K`, `C`, `Q`, `W`, `/`. On phones the plan is swipe actions on cards.

## Strengths and risks
- Most fun and most mobile-friendly. The give-back estimate should lift completion.
- Risk: colourful and casual can undersell $90k jobs. Re-branding takes more than a colour swap because the personality lives in the shapes and motion.

# Rebirth — Style Reference
> arcade night sky, built to ship. A midnight canvas scattered with smoke-colour splatters, tinted-glass slabs floating on it, and loud white uppercase type doing the talking.

**Theme:** dark

This file, `theme.css`, `variables.css` and `tokens.json` are written from the Rebirth Design System canvas (https://claude.ai/artifact/PJLgVz4Q9Awh2ZfmyWfESu), version 1.0. Where they disagree with the canvas, the canvas wins. Layout measurements are taken at a 1680px desktop reference width with a 1240px content container; type is fluid below 1440px.

Rebirth sites run on a Midnight canvas (#030620), a near-black navy, with smoke-colour splatters cut from the brand's astronaut artwork scattered behind the content. Text is almost entirely white. Structure comes from oversized tinted-glass feature blocks with 120px corner radii, each holding a 104px-radius media inset filled with a smoke-accent glow and product UI. Headings are angular, uppercase Oxanium at weight 702 with tight leading; body copy is DM Sans at 16–20px. Controls are compact rounded rectangles (12–16px radius), mostly solid white, with one Rebirth Blue (#0161ef) filled button per group. No box shadows and no borders: depth comes from translucency, blur and floating objects.

## Tokens — Colors

| Name | Value | Token | Role |
|------|-------|-------|------|
| Rebirth Blue | `#0161ef` | `--color-rebirth-blue` | Secondary filled CTA, nav link hover fill, app-icon tile, glow behind surface samples — the one brand colour allowed on a control. White text on it is 5.3:1; never use it as text on Midnight (3.8:1) |
| Midnight | `#030620` | `--color-midnight` | Page canvas — the near-black navy every section sits on; smoke-colour splatters are layered over it |
| White | `#ffffff` | `--color-white` | All text on Midnight, primary CTA fill, nav pill and nav button fill — the dominant foreground |
| Black | `#000000` | `--color-black` | Logo on light backgrounds, deepest shadow areas inside mock-ups |
| Not Quite Black | `#23272a` | `--color-not-quite-black` | Label text on white buttons; dark chrome inside mock-ups |
| Fog | `#c7c8ce` | `--color-fog` | Hover fill of white controls |
| Ember | `#e96a51` | `--color-ember` | Smoke accent — warm glow inside media and illustrations |
| Amber | `#e49b35` | `--color-amber` | Smoke accent — highlights; tint for Glass Amber |
| Lime | `#a9dd41` | `--color-lime` | Smoke accent — status dots and live indicators |
| Emerald | `#1dcd57` | `--color-emerald` | Smoke accent — focus ring, skip link; tint for Glass Emerald |
| Sky | `#17a9e0` | `--color-sky` | Smoke accent — cool glow; tint for Glass Sky |
| Cobalt | `#6f8ce0` | `--color-cobalt` | Smoke accent — blue wash; tint for Glass Cobalt, the default glass |
| Violet | `#8c51a4` | `--color-violet` | Smoke accent — glow only (3.6:1 on Midnight, too dark for text); tint for Glass Violet |
| Orchid | `#cb62a6` | `--color-orchid` | Smoke accent — magenta glow; tint for Glass Orchid |
| White 70 | `rgba(255, 255, 255, 0.7)` | `--color-white-70` | Muted labels, captions, footer headings |
| White 10 | `rgba(255, 255, 255, 0.1)` | `--color-white-10` | Input fill, hairline dividers, panel outlines |

The eight smoke accents (Ember to Orchid) were sampled from the bright smoke inside the astronaut silhouettes on rebirthwebdesign.com.au. They live inside media insets, illustrations, glows and glass tints. They never appear on controls or as text.

### Tinted glass — card backgrounds

Every glass surface is a 135° gradient from a smoke accent at 22% opacity to white at 4% by 70% of the way across, over the canvas, with `backdrop-filter: blur(10px)`. Rotate tints so neighbouring cards never match. Text on glass stays white. Glass Cobalt is the default.

| Name | Value | Token | Suggested use |
|------|-------|-------|---------------|
| Glass Cobalt | `linear-gradient(135deg, rgba(111, 140, 224, 0.22), rgba(255, 255, 255, 0.04) 70%)` | `--glass-cobalt` | Default glass; headline specimens, feature blocks |
| Glass Orchid | `linear-gradient(135deg, rgba(203, 98, 166, 0.22), rgba(255, 255, 255, 0.04) 70%)` | `--glass-orchid` | Feature cards |
| Glass Sky | `linear-gradient(135deg, rgba(23, 169, 224, 0.22), rgba(255, 255, 255, 0.04) 70%)` | `--glass-sky` | Info and tips |
| Glass Violet | `linear-gradient(135deg, rgba(140, 81, 164, 0.22), rgba(255, 255, 255, 0.04) 70%)` | `--glass-violet` | Quotes and asides |
| Glass Amber | `linear-gradient(135deg, rgba(228, 155, 53, 0.22), rgba(255, 255, 255, 0.04) 70%)` | `--glass-amber` | Pricing and offers |
| Glass Emerald | `linear-gradient(135deg, rgba(29, 205, 87, 0.22), rgba(255, 255, 255, 0.04) 70%)` | `--glass-emerald` | Success and status |

## Tokens — Typography

### Oxanium — All headings, the marquee band and the wordmark. · `--font-display`
- **Weight:** 702 only
- **Sizes:** 20px, 27→36px, 32→48px, 36→56px, 47→61px, plus 72px and 48px on inner pages
- **Line height:** 1.05 on anything that can wrap, 1.15 on 20px titles, 1.2 on heading-lg (0.41 on the single-line marquee)
- **Letter spacing:** -0.01em (inner-page h1 -0.03em, h2 -0.02em); the wordmark uses +0.05em
- **Text transform:** uppercase, always
- **Role:** All headings, the marquee band and the wordmark. Angular and loud: headlines read as engineered blocks.
- **Loading:** Google Fonts, variable weight axis 200–800

### DM Sans — Body copy, nav links, button labels and labels. · `--font-text`
- **Weights:** 400, 500
- **Sizes:** 16px, 20px
- **Line height:** 1.2–1.5
- **Letter spacing:** 0.25px on 20px button labels, 0.016em on 20px paragraphs, normal elsewhere
- **Role:** Regular (400) for reading text and large buttons; Medium (500) for nav links and compact controls. Never above 500.

### Type Scale

Sizes are in `rem` so they follow the visitor's browser text size. The four display sizes are fluid: `clamp()` from their small size at 768px to full size at 1440px (heading-lg reaches full size at 1280px). Spacing, radii and controls stay in px.

| Role | Family | Weight | Size | Line Height | Letter Spacing | Token |
|------|--------|--------|------|-------------|----------------|-------|
| body | DM Sans | 400 | 16px | 1.5 | — | `--text-body` |
| nav | DM Sans | 500 | 16px | 1.2 | — | `--text-nav` |
| label | DM Sans | 400 | 16px | 1.25 | — | `--text-label` |
| body-xl | DM Sans | 400 | 20px | 1.3 | 0.016em | `--text-body-xl` |
| heading | Oxanium | 702 | 27→36px | 1.05 | -0.01em | `--text-heading` |
| heading-lg | Oxanium | 702 | 32→48px | 1.2 | -0.01em | `--text-heading-lg` |
| display | Oxanium | 702 | 36→56px | 1.05 | -0.01em | `--text-display` |
| marquee | Oxanium | 702 | 47→61px | 0.41 | -0.01em | `--text-marquee` |
| page-title | Oxanium | 702 | 72px | 1.05 | -0.03em | `--text-page-title` |
| page-heading | Oxanium | 702 | 48px | 1.05 | -0.02em | `--text-page-heading` |
| title-sm | Oxanium | 702 | 20px | 1.15 | — | `--text-title-sm` |

### Leading

| Token | Value | Used for |
|-------|-------|----------|
| `--leading-tight` | 1.05 | Display, heading, inner-page h1/h2. Minimum for any heading that can wrap. |
| `--leading-snug` | 1.15 | 20px card and section titles |
| `--leading-heading` | 1.2 | heading-lg, board titles, nav |
| `--leading-body-xl` | 1.3 | Hero and feature copy |
| `--leading-body` | 1.5 | Body, card copy, footer links |

Single-line specimens (the marquee) are exempt. Never set a heading that can wrap below 1.05: display caps collide.

## Tokens — Spacing & Shapes

**Density:** spacious

### Spacing Scale

Literal px names: `p-16` is 16px, `gap-48` is 48px. Only these steps exist; anything else is an arbitrary value.

| Name | Value | Token |
|------|-------|-------|
| 4 | 4px | `--spacing-4` |
| 8 | 8px | `--spacing-8` |
| 10 | 10px | `--spacing-10` |
| 12 | 12px | `--spacing-12` |
| 16 | 16px | `--spacing-16` |
| 20 | 20px | `--spacing-20` |
| 24 | 24px | `--spacing-24` |
| 28 | 28px | `--spacing-28` |
| 36 | 36px | `--spacing-36` |
| 40 | 40px | `--spacing-40` |
| 48 | 48px | `--spacing-48` |
| 56 | 56px | `--spacing-56` |
| 64 | 64px | `--spacing-64` |
| 128 | 128px | `--spacing-128` |
| 144 | 144px | `--spacing-144` |
| 176 | 176px | `--spacing-176` |

### Border Radius

| Element | Value |
|---------|-------|
| buttons | 12px |
| nav controls | 16px |
| inputs | 16px |
| media | 104px |
| cards | 120px |

The 104px and 120px radii only work at slab scale (600px+ tall). They step down to 72px / 88px at 992–1439px and 48px / 56px on phones.

### Layout

- **Page max-width:** 1240px (container), with 40px side gutters
- **Section gap:** 144–190px between feature blocks
- **Card padding:** 28px (52px on the text side)
- **Card inner gap:** 48px between media inset and text column
- **Element gap:** 8px
- **Breakpoints:** 1440 · 992 · 768 · 568

## Components

### Primary CTA Button (White)
**Role:** Main conversion action ("Start Your Project")

Solid White (#ffffff) fill, Not Quite Black (#23272a) text. 12px border-radius. 65px tall, 24px horizontal padding (56px left when a leading icon is present). DM Sans 400 at 20px, line-height 26px, letter-spacing 0.25px. Hover fill Fog (#c7c8ce). No border, no shadow. Transition 0.2s ease-in-out.

### Secondary CTA Button (Rebirth Blue)
**Role:** Paired alternative action ("How We Work")

Rebirth Blue (#0161ef) fill, White text. Same size and label style as the primary. One per button group. Sits beside the white button at equal height.

### Nav Button
**Role:** Persistent top-right action ("Contact")

White fill, 16px border-radius, 39px tall, 16px horizontal padding. DM Sans 500 at 16px, line-height 1.2. Hover fill Fog. Stays fixed at the top right while scrolling.

### Compact Button
**Role:** Actions on inner pages ("Start now")

White fill, 12px border-radius, 48px tall, 24px horizontal padding. DM Sans 500 at 16px.

### Button Hover Glow
**Role:** Hover state shared by every button (primary, secondary, nav, compact)

A gradient glow around the outside edge of the button that follows its circumference: a 3px ring plus a 12px blurred halo, both matching the button radius. Conic gradient starting Emerald (#1dcd57) into Orchid (#cb62a6) into Rebirth Blue (#0161ef) and back to Emerald. Fades in over 0.3s. While hovered the colours spin slowly around the button, one full revolution every 4s, linear. Once per full revolution there is a slight pulse at the top-right corner: the halo there brightens briefly (about 0.8s) and settles. White buttons still fill Fog underneath. Under `prefers-reduced-motion` the glow shows but does not spin or pulse.

### Navigation Bar
**Role:** Top-level site navigation

80px transparent bar over the hero: logo lockup left, centred row of White links (DM Sans 500, 16px; some with dropdown chevrons), nav button right. Link hover fills Rebirth Blue over 0.4s. Past the hero, the links scroll away and the lockup collapses into a small White pill (16px radius) pinned top-left with a 0.2s cross-fade, mirrored by the nav button top-right.

### Glass Feature Block
**Role:** Alternating product feature sections

1240×610px slab, 120px border-radius. Background is a tinted glass gradient (Glass Cobalt by default) with `backdrop-filter: blur(10px)`. Padding 28px (52px on the text side), 48px gap. Two columns: media inset on one side, heading and paragraph on the other; sides alternate block to block. No border, no shadow, no entrance motion.

### Media Inset
**Role:** Screenshot or animation frame inside a feature block

727×554px, 104px border-radius, overflow clipped. Filled with a smoke-accent glow (orchid, emerald or cobalt) rising from the bottom edge over a Midnight-to-Violet base, behind product UI or a looping graphic. The inset is where accent colour lives.

### Feature Text Column
**Role:** Copy inside a feature block

Heading: Oxanium 702, 36px, line-height 1.05, uppercase, White, -0.01em, wrapping to 2–3 short lines. Paragraph: DM Sans 400, 20px, line-height 26px, White.

### Marquee Band
**Role:** Full-width rhythm break between feature groups

Edge-to-edge band, Midnight at the edges brightening to Rebirth Blue in the centre, scrolling the words FAST / SAFE / RANK / STAY LIVE in Oxanium 702 at 61px, uppercase, White, separated by small white logo marks. Scrolls left at 45.5px per second, linear, as a seamless loop.

### Language Select
**Role:** Footer locale picker

White 10% fill, 16px border-radius, 314×56px. Padding 24px left, 16px right. DM Sans 400 at 16px, White text. Label above in White 70%.

### FAQ Item
**Role:** Question and answer list

Question row in DM Sans 500 at 20px, line-height 28px, with a 2px White 10% divider below. The answer shows instantly; the plus icon fades out in 250ms on open and back in over 500ms on close. One item open at a time.

## Do's and Don'ts

### Do
- Set every heading in Oxanium 702, uppercase, with -0.01em tracking and leading of 1.05 on anything that can wrap
- Keep text White on Midnight or black; use White 70% only for labels and captions
- Use solid White as the primary button fill and Rebirth Blue for one paired secondary action
- Use 12px radius on buttons and 16px on nav-level controls and inputs
- Build feature sections as tinted-glass slabs: 120px radius, a `--glass-*` gradient, 10px backdrop blur, with a 104px-radius media inset
- Rotate glass tints so neighbouring cards never match
- Put smoke accents inside media insets, illustrations and glass tints
- Leave generous vertical air (144–190px) between feature blocks so the canvas reads through

### Don't
- Do not add drop shadows or borders: depth comes from translucency and blur
- Do not use pill (fully rounded) buttons: controls are rounded rectangles at 12–16px
- Do not set headings in mixed case or in the text face
- Do not use weights above 500 in DM Sans, or any Oxanium weight other than 702
- Do not set a heading that can wrap below 1.05 leading
- Do not place body text on a light surface: there are no light sections
- Do not use Rebirth Blue as a text colour on Midnight (3.8:1) or Violet as text at all (3.6:1)
- Do not put smoke accents on controls or text
- Do not use plain white glass: glass is always tinted
- Do not apply the 120px radius to small elements

## Surfaces

| Level | Name | Value | Purpose |
|-------|------|-------|---------|
| 0 | Midnight Canvas | `#030620` | Page background, with smoke-colour splatters |
| 1 | Glass Block | `linear-gradient(135deg, rgba(111, 140, 224, 0.22), rgba(255, 255, 255, 0.04) 70%)` | Feature blocks and cards: Glass Cobalt (or another `--glass-*` tint) with 10px backdrop blur |
| 2 | White Control | `#ffffff` | Primary buttons, nav pill, nav button |
| 3 | Rebirth Blue Action | `#0161ef` | Secondary filled CTA, the only solid brand-colour control surface |

## Elevation

Shadowless. Hierarchy comes from tinted glass slabs with backdrop blur over the canvas, solid white controls against dark, and floating objects (blurred 6–7px in the far field, sharp in the near field) that create parallax depth around the blocks.

## Imagery

Illustration-led. Three layers: (1) a splatter field of about 15 smoke-colour spots cut from the original astronaut artwork, 26–120px, rotated up to ±35°, 75–100% opacity, always behind content and clear of text, seeded so layouts are stable; (2) original chunky, angular 3D-style props (coins, rockets, gems, robots) on the brand palette, floating between sections; (3) product imagery as real or mocked UI inside the media insets, on smoke-accent glows. Never borrowed characters or third-party logos.

## Logo

The mark is the cube R, drawn on a 30° grid: every line 18 units, every space 14 units (the hexagon is 128 units wide). The wordmark is REBIRTH in Oxanium 702, uppercase, +0.05em tracking, set from outlines in final files.

- **Cap height:** 58% of the mark's height, the height of the inner R
- **Stroke match:** letter stems equal the mark's line weight, 12.2% of the mark's height
- **Gap between mark and wordmark:** 24.6% of the mark's height (twice the line weight)
- **Clear space:** half the mark's height on every side
- **Minimum size:** lockup 32px tall, mark alone 20px tall
- **Versions:** white on Midnight (primary), Midnight on white, white on black, and the mark alone in white on Rebirth Blue as the app icon
- **Do:** use single-colour white, Midnight or black, and keep mark and word locked at these proportions
- **Don't:** fill the logo with smoke accents, add effects, re-space the lockup or swap the wordmark font

## Motion

GSAP 3 with ScrollTrigger. Content never animates in. Motion lives in controls, floating objects, splatters and media loops, and everything sits behind `prefers-reduced-motion: no-preference`.

| Interaction | Timing | Detail |
|-------------|--------|--------|
| Control hover | 0.2–0.3s | ease-in-out · `--transition-control` |
| Button hover glow | 0.3s in · 4s per revolution | gradient ring spins slowly, linear, looping while hovered; slight pulse at the top-right corner once per revolution (0.8s); static under reduced motion |
| Nav link hover | 0.4s | background to Rebirth Blue |
| Dropdown open | 0.25s | ease; chevron 0→180°; decor y 50→0 over 0.6s |
| Accordion icon | 0.25s / 0.5s | plus out on open, back on close; panel instant |
| Scroll parallax | scrub 0.5–0.8 | linear; objects move y ±40–240px across a section |
| Idle bob | 2s each way | sine.inOut; y -10↔0, loop |
| Splatter fade | 0.5s | power1.in; holds 1–2s; three staggered sequences |
| Marquee | 45.5px/s | linear, leftwards, seamless one-set loop |
| Carousel step | 0.6–0.8s | CSS ease curve; autoplay 5–9s, pause on hover |

## Agent Prompt Guide

## Quick Color Reference
- Page background: #030620 (Midnight)
- Card/content surface: Glass Cobalt gradient + 10px backdrop blur
- Primary text/headings: #ffffff (White)
- Primary action: #ffffff fill, #23272a text
- Secondary action: #0161ef (Rebirth Blue) fill, #ffffff text
- Muted text: rgba(255,255,255,0.7)
- Input fill: rgba(255,255,255,0.1)
- Accents (media and glass tints only): #e96a51 #e49b35 #a9dd41 #1dcd57 #17a9e0 #6f8ce0 #8c51a4 #cb62a6

## Example Component Prompts
1. Create a Primary Action Button: #ffffff background, #23272a text, 12px radius, 65px tall, 24px horizontal padding, DM Sans 400 at 20px with 0.25px letter-spacing. Hover fill #c7c8ce over 0.2s, plus the hover glow: a 3px conic-gradient ring with a 12px blurred halo outside the edge (#1dcd57 → #cb62a6 → #0161ef), spinning slowly at 4s per revolution with a slight pulse at the top-right corner once per revolution. No border, no shadow.

2. **Hero**: #030620 background with smoke-colour splatters behind the content. Left column: h1 in Oxanium 702, 56px, line-height 1.05, uppercase, white, -0.01em tracking, two or three short lines. Paragraph below in DM Sans 400 20px/26px white. Beneath: white button and #0161ef button side by side, both 65px tall, 12px radius.

3. **Glass Feature Block**: 1240px wide, 610px tall, 120px radius, background linear-gradient(135deg, rgba(111,140,224,0.22), rgba(255,255,255,0.04) 70%), backdrop-filter blur(10px), padding 28px 52px 28px 28px, 48px gap. Left: media inset 727×554px with 104px radius and an orchid glow rising from the bottom over a #030620 to #8c51a4 base, holding a phone mock-up. Right: 36px Oxanium 702 uppercase heading (line-height 1.05) and a 20px/26px white paragraph.

4. **Card row**: three cards, 40px radius, 28px padding, each with a different glass tint (cobalt, orchid, sky). Title in Oxanium 702 at 20px, line-height 1.15, uppercase. Body in DM Sans 400 16px/24px at 70% white.

5. **Marquee Band**: Full-width band, linear-gradient(90deg, #030620, #0161ef 50%, #030620), scrolling words in Oxanium 702 at 61px uppercase white, separated by small white logo marks, 45.5px per second.

## Signature Motifs

Three visual signatures define a Rebirth page: (1) The tinted glass slab: a 120px-radius frosted block with a 104px-radius glowing media inset; the nested oversized radii are the most recognisable shape on the page. (2) Angular uppercase headlines: Oxanium 702, stacked at 1.05 leading, reading as engineered white blocks. (3) The midnight sky: #030620 canvas with smoke-colour splatters and floating objects, with solid white rounded-rectangle controls sitting on top.

## Quick Start

### CSS Custom Properties

```css
:root {
  /* Colors */
  --color-rebirth-blue: #0161ef;
  --color-midnight: #030620;
  --color-white: #ffffff;
  --color-black: #000000;
  --color-not-quite-black: #23272a;
  --color-fog: #c7c8ce;
  --color-ember: #e96a51;
  --color-amber: #e49b35;
  --color-lime: #a9dd41;
  --color-emerald: #1dcd57;
  --color-sky: #17a9e0;
  --color-cobalt: #6f8ce0;
  --color-violet: #8c51a4;
  --color-orchid: #cb62a6;
  --color-white-70: rgba(255, 255, 255, 0.7);
  --color-white-10: rgba(255, 255, 255, 0.1);

  /* Typography — Font Families */
  --font-display: 'Oxanium', 'Arial Narrow', Arial, sans-serif;
  --font-text: 'DM Sans', ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;

  /* Typography — Scale (rem follows the browser text size; clamp() runs 768px → 1440px, heading-lg → 1280px) */
  --text-body: 1rem;
  --text-body--line-height: 1.5;
  --text-nav: 1rem;
  --text-nav--line-height: 1.2;
  --text-label: 1rem;
  --text-label--line-height: 1.25;
  --text-body-xl: 1.25rem;
  --text-body-xl--line-height: 1.3;
  --text-body-xl--letter-spacing: 0.016em;
  --text-heading: clamp(1.6875rem, 1.0446rem + 1.3393vw, 2.25rem);
  --text-heading--line-height: 1.05;
  --text-heading--letter-spacing: -0.01em;
  --text-heading-lg: clamp(2rem, 0.5rem + 3.125vw, 3rem);
  --text-heading-lg--line-height: 1.2;
  --text-heading-lg--letter-spacing: -0.01em;
  --text-display: clamp(2.25rem, 0.8214rem + 2.9762vw, 3.5rem);
  --text-display--line-height: 1.05;
  --text-display--letter-spacing: -0.01em;
  --text-marquee: clamp(2.9375rem, 1.9375rem + 2.0833vw, 3.8125rem);
  --text-marquee--line-height: 0.41;
  --text-marquee--letter-spacing: -0.01em;
  --text-page-title: 4.5rem;
  --text-page-title--line-height: 1.05;
  --text-page-title--letter-spacing: -0.03em;
  --text-page-heading: 3rem;
  --text-page-heading--line-height: 1.05;
  --text-page-heading--letter-spacing: -0.02em;
  --text-title-sm: 1.25rem;
  --text-title-sm--line-height: 1.15;
  --tracking-button: 0.25px;

  /* Typography — Leading (never set a wrapping heading below tight) */
  --leading-tight: 1.05;
  --leading-snug: 1.15;
  --leading-heading: 1.2;
  --leading-body-xl: 1.3;
  --leading-body: 1.5;

  /* Typography — Weights */
  --font-weight-regular: 400;
  --font-weight-medium: 500;
  --font-weight-display: 702;

  /* Spacing */
  --spacing-4: 4px;
  --spacing-8: 8px;
  --spacing-10: 10px;
  --spacing-12: 12px;
  --spacing-16: 16px;
  --spacing-20: 20px;
  --spacing-24: 24px;
  --spacing-28: 28px;
  --spacing-36: 36px;
  --spacing-40: 40px;
  --spacing-48: 48px;
  --spacing-56: 56px;
  --spacing-64: 64px;
  --spacing-128: 128px;
  --spacing-144: 144px;
  --spacing-176: 176px;

  /* Border Radius */
  --radius-md: 12px;
  --radius-lg: 16px;
  --radius-4xl: 104px;
  --radius-5xl: 120px;

  /* Layout */
  --page-max-width: 1240px;
  --page-gutter: 40px;
  --section-gap: 190px;
  --card-padding: 28px;
  --card-gap: 48px;
  --element-gap: 8px;

  /* Named Radii */
  --radius-buttons: 12px;
  --radius-nav-controls: 16px;
  --radius-inputs: 16px;
  --radius-media: 104px;
  --radius-cards: 120px;

  /* Effects */
  --blur-glass: 10px;
  --transition-control: 0.2s ease-in-out;

  /* Surfaces */
  --surface-midnight-canvas: #030620;
  --surface-glass-block: var(--glass-cobalt);
  --surface-white-control: #ffffff;
  --surface-rebirth-blue-action: #0161ef;

  /* Tinted glass — card backgrounds (rotate so neighbours never match; text stays white) */
  --glass-cobalt: linear-gradient(135deg, rgba(111, 140, 224, 0.22), rgba(255, 255, 255, 0.04) 70%);
  --glass-orchid: linear-gradient(135deg, rgba(203, 98, 166, 0.22), rgba(255, 255, 255, 0.04) 70%);
  --glass-sky: linear-gradient(135deg, rgba(23, 169, 224, 0.22), rgba(255, 255, 255, 0.04) 70%);
  --glass-violet: linear-gradient(135deg, rgba(140, 81, 164, 0.22), rgba(255, 255, 255, 0.04) 70%);
  --glass-amber: linear-gradient(135deg, rgba(228, 155, 53, 0.22), rgba(255, 255, 255, 0.04) 70%);
  --glass-emerald: linear-gradient(135deg, rgba(29, 205, 87, 0.22), rgba(255, 255, 255, 0.04) 70%);

  /* Motion */
  --duration-hover: 0.2s;
  --duration-nav-hover: 0.4s;
  --duration-dropdown: 0.25s;
  --duration-accordion-open: 0.25s;
  --duration-accordion-close: 0.5s;
  --duration-splatter-fade: 0.5s;
  --duration-carousel: 0.6s;
  --marquee-speed: 45.5px;
  --scrub-parallax: 0.6;

  /* Button hover glow: a ring outside the button edge that spins slowly,
     with a slight pulse at the top-right corner once per revolution */
  --glow-hover-gradient: conic-gradient(from var(--glow-angle, 0deg), #1dcd57, #cb62a6, #0161ef, #1dcd57);
  --glow-ring-width: 3px;
  --glow-halo-blur: 12px;
  --duration-glow-fade: 0.3s;
  --duration-glow-orbit: 4s;
  --duration-glow-pulse: 0.8s;
}
```

### Tailwind v4

```css
@theme {
  /* Colors */
  --color-rebirth-blue: #0161ef;
  --color-midnight: #030620;
  --color-white: #ffffff;
  --color-black: #000000;
  --color-not-quite-black: #23272a;
  --color-fog: #c7c8ce;
  --color-ember: #e96a51;
  --color-amber: #e49b35;
  --color-lime: #a9dd41;
  --color-emerald: #1dcd57;
  --color-sky: #17a9e0;
  --color-cobalt: #6f8ce0;
  --color-violet: #8c51a4;
  --color-orchid: #cb62a6;
  --color-white-70: rgba(255, 255, 255, 0.7);
  --color-white-10: rgba(255, 255, 255, 0.1);

  /* Typography */
  --font-display: 'Oxanium', 'Arial Narrow', Arial, sans-serif;
  --font-text: 'DM Sans', ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;

  /* Typography — Scale (rem follows the browser text size; clamp() runs 768px → 1440px, heading-lg → 1280px) */
  --text-body: 1rem;
  --text-body--line-height: 1.5;
  --text-nav: 1rem;
  --text-nav--line-height: 1.2;
  --text-label: 1rem;
  --text-label--line-height: 1.25;
  --text-body-xl: 1.25rem;
  --text-body-xl--line-height: 1.3;
  --text-body-xl--letter-spacing: 0.016em;
  --text-heading: clamp(1.6875rem, 1.0446rem + 1.3393vw, 2.25rem);
  --text-heading--line-height: 1.05;
  --text-heading--letter-spacing: -0.01em;
  --text-heading-lg: clamp(2rem, 0.5rem + 3.125vw, 3rem);
  --text-heading-lg--line-height: 1.2;
  --text-heading-lg--letter-spacing: -0.01em;
  --text-display: clamp(2.25rem, 0.8214rem + 2.9762vw, 3.5rem);
  --text-display--line-height: 1.05;
  --text-display--letter-spacing: -0.01em;
  --text-marquee: clamp(2.9375rem, 1.9375rem + 2.0833vw, 3.8125rem);
  --text-marquee--line-height: 0.41;
  --text-marquee--letter-spacing: -0.01em;
  --text-page-title: 4.5rem;
  --text-page-title--line-height: 1.05;
  --text-page-title--letter-spacing: -0.03em;
  --text-page-heading: 3rem;
  --text-page-heading--line-height: 1.05;
  --text-page-heading--letter-spacing: -0.02em;
  --text-title-sm: 1.25rem;
  --text-title-sm--line-height: 1.15;
  --tracking-button: 0.25px;

  /* Typography — Leading (never set a wrapping heading below tight) */
  --leading-tight: 1.05;
  --leading-snug: 1.15;
  --leading-heading: 1.2;
  --leading-body-xl: 1.3;
  --leading-body: 1.5;

  /* Spacing */
  --spacing-4: 4px;
  --spacing-8: 8px;
  --spacing-10: 10px;
  --spacing-12: 12px;
  --spacing-16: 16px;
  --spacing-20: 20px;
  --spacing-24: 24px;
  --spacing-28: 28px;
  --spacing-36: 36px;
  --spacing-40: 40px;
  --spacing-48: 48px;
  --spacing-56: 56px;
  --spacing-64: 64px;
  --spacing-128: 128px;
  --spacing-144: 144px;
  --spacing-176: 176px;

  /* Border Radius */
  --radius-md: 12px;
  --radius-lg: 16px;
  --radius-4xl: 104px;
  --radius-5xl: 120px;

  /* Breakpoints */
  --breakpoint-sm: 568px;
  --breakpoint-md: 768px;
  --breakpoint-lg: 992px;
  --breakpoint-xl: 1440px;

  /* Button hover glow: spins slowly (one revolution per 4s) with a slight
     pulse at the top-right corner once per revolution */
  --animate-glow-orbit: glow-orbit 4s linear infinite;
  --animate-glow-pulse: glow-pulse 4s ease-in-out infinite;

  @keyframes glow-orbit {
    to { --glow-angle: 360deg; }
  }
  @keyframes glow-pulse {
    0%, 80%, 100% { --glow-pulse: 0; }
    90% { --glow-pulse: 0.7; }
  }
}
```

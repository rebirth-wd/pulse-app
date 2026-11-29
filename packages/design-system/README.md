# @rebirth-wd/design-system

Subtropic design tokens and core HTML/CSS components for Rebirth client sites and Rebirth Pulse (DECISIONS.md D13, D14).

## Install

```
npm install @rebirth-wd/design-system
```

## Use

```css
@import "@rebirth-wd/design-system/styles.css"; /* tokens + components */
```

Or pick pieces: `tokens.css` (CSS variables only), `components.css`, `tailwind.css` (Tailwind v4 theme, load after `@import "tailwindcss";` and tokens.css).

JS: `import { themes, tokens, contrastRatio } from "@rebirth-wd/design-system"`.

## Theme layers

| Layer | Selector | Purpose |
|---|---|---|
| Client brand | `:root`, `[data-theme="site"]` | Subtropic defaults. A client site overrides these. |
| Rebirth Pulse | `[data-theme="pulse"]` | Pulse widget and dashboard. Not overridden by clients. |

Cascade layers are `ds.tokens, ds.brand, ds.components`. Put client overrides in `ds.brand`:

```css
@layer ds.brand {
  :root { --ds-color-accent: #0B5FFF; --ds-color-link: #0B5FFF; --ds-color-focus: #0B5FFF; }
}
```

Run the contrast tests (`pnpm --filter @rebirth-wd/design-system test`) against any new brand colours.

## Components

Core (v0.1): `ds-container`, `ds-heading`, `ds-skip-link`, `ds-button` (`--accent`, `--soft`, `--ghost`), `ds-chip` (`aria-pressed`), `ds-card`, `ds-field` / `ds-label` / `ds-input` / `ds-hint` / `ds-error`, `ds-badge` (`--new`, `--quoted`, `--won`, `--overdue`). 

Site (v0.2): `ds-visually-hidden`, `ds-section` (`ds-section--tight`, `ds-section__head`, `ds-section__title`), `ds-eyebrow`, `ds-lead`, `ds-grid` (set `--ds-grid-min`), `ds-nav` (`ds-nav__inner`, `ds-nav__brand`, `ds-nav__links`, `ds-nav__link` with `aria-current`, `ds-nav__actions`), `ds-search-trigger`, `ds-dock` (+ `ds-has-dock` on body), `ds-dialog` (`ds-dialog__input`, `ds-dialog__list`, `ds-dialog__item`), `ds-hero` (`ds-hero__main`, `ds-hero__title`, `ds-hero__tiles`), `ds-tile` (`ds-tile--quote`, `ds-tile__quote`), `ds-trust`, `ds-media-card` (`ds-media-card__media`, `ds-media-card__body`, `ds-media-card__title`, `ds-media-card__meta`), `ds-tags`, `ds-testimonial`, `ds-stars`, `ds-steps`, `ds-faq` (`ds-faq__answer`, on `<details>`), `ds-cta-band` (`ds-cta-band__actions`), `ds-footer` (`ds-footer__grid`, `ds-footer__legal`), `ds-fieldset`, `ds-choices`, `ds-choice`, `ds-check`, `ds-alert` (`ds-alert--success`, `ds-alert--danger`), `ds-prose`.

Pulse dashboard (v0.3): `ds-app-bar` (`ds-app-bar__brand`, `ds-app-bar__tenant`, `ds-app-bar__nav`, `ds-app-bar__actions`), `ds-kpis`, `ds-kpi` (`ds-kpi__value`, `ds-kpi__label`, `ds-kpi--alert`), `ds-segmented`, `ds-search`, `ds-kbd`, `ds-leads`, `ds-lead` (`ds-lead__name`, `ds-lead__open`, `ds-lead__meta`, `ds-lead__actions`), `ds-action` (`ds-action--primary`), `ds-avatar` (`ds-avatar--hot`), `ds-badge--contacted`, `ds-badge--lost`, `ds-drawer` (`ds-drawer__head`, `ds-drawer__body`, on `<dialog>`), `ds-facts`, `ds-toast`, `ds-empty` (`ds-empty__title`).

Every transition and view transition is off under `prefers-reduced-motion: reduce`.

Fonts (Bricolage Grotesque, Figtree) are not bundled: self-host them in the consuming site and preload.

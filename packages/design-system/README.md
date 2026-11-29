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

## Components (v0.1)

`ds-container`, `ds-heading`, `ds-skip-link`, `ds-button` (`--accent`, `--soft`, `--ghost`), `ds-chip` (`aria-pressed`), `ds-card`, `ds-field` / `ds-label` / `ds-input` / `ds-hint` / `ds-error`, `ds-badge` (`--new`, `--quoted`, `--won`, `--overdue`). Every transition and view transition is off under `prefers-reduced-motion: reduce`.

Fonts (Bricolage Grotesque, Figtree) are not bundled: self-host them in the consuming site and preload.

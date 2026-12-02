---
paths:
  - "packages/design-system/**"
---

# Design system (packages/design-system)

- `src/tokens.ts` is the single source of truth. `pnpm build` generates `dist/tokens.css` (`--ds-*` variables), `dist/tailwind.css` (Tailwind v4 `@theme inline`), `dist/components.css`, `dist/styles.css`.
- Theme layers: `:root` / `[data-theme="site"]` = client brand (clients override in `@layer ds.brand`), `[data-theme="pulse"]` = Rebirth Pulse brand.
- Tests check every colour pair against WCAG contrast (and text on every glass tint), that tokens match `design/rebirth/tokens.json` (a copy of the Rebirth Design System canvas, D67), and that components use only defined tokens, no raw colours, and drop all motion under reduced motion. Changing a token value or renaming a class is a breaking change.
- Rebirth rules the tests enforce (D67): `--ds-color-accent` is a fill, never a text colour (use `--ds-color-accent-text`); no fixed font weights (`--ds-heading-weight`, `--ds-weight-strong`); no shadows; buttons, chips and inputs are rounded rectangles, never pills. Headings are uppercase through `--ds-heading-transform`, so a client theme can switch that off.

---
paths:
  - "packages/design-system/**"
---

# Design system (packages/design-system)

- `src/tokens.ts` is the single source of truth. `pnpm build` generates `dist/tokens.css` (`--ds-*` variables), `dist/tailwind.css` (Tailwind v4 `@theme inline`), `dist/components.css`, `dist/styles.css`.
- Theme layers: `:root` / `[data-theme="site"]` = client brand (clients override in `@layer ds.brand`), `[data-theme="pulse"]` = Rebirth Pulse brand.
- Tests check every colour pair against WCAG contrast, that tokens match `design/proposals/b-subtropic/tokens.json`, and that components use only defined tokens, no raw colours, and drop all motion under reduced motion. Changing a token value or renaming a class is a breaking change.

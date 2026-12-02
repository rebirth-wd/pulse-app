# @rebirth-wd/design-system

## 0.3.1

### Patch Changes

- d2ac760: Lead card (`ds-lead` inside `ds-leads`): the text keeps its room. The card is now a wrapping row, so the buttons sit beside the text when there is space and underneath when there is not, and it no longer picks up the 40-character width of the intro paragraph that shares its class name.

## 0.3.0

### Minor Changes

- c50bbcd: Pulse dashboard components: `ds-app-bar`, `ds-kpis`/`ds-kpi`, `ds-segmented`, `ds-search`, `ds-kbd`, `ds-leads`/`ds-lead`, `ds-action`, `ds-avatar`, `ds-badge--contacted`, `ds-badge--lost`, `ds-drawer`, `ds-facts`, `ds-toast`, `ds-empty`. `ds-input` and `ds-fieldset` no longer force their containers wider than a phone screen (`min-inline-size: 0`).

## 0.2.0

### Minor Changes

- d0f5186: Add site components for the demo site and client rebuilds (D14): section, eyebrow, lead, grid, floating pill nav, search trigger, mobile dock, dialog (command palette), bento hero, photo tile, trust pills, media card, tags, testimonial, steps, FAQ accordion, CTA band, footer, fieldset/choice/check form controls, alerts, prose, visually-hidden. Additive only.

## 0.1.0

- First release: Subtropic tokens (D14) as CSS variables and a Tailwind v4 theme, two theme layers (client brand, Rebirth Pulse), core components (button, chip, card, field, badge, skip link, container), reduced-motion handling.

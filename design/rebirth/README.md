# Rebirth design system (D68)

Source of truth for `packages/design-system` since 2026-12-02. `tokens.json` and `DESIGN.md` are copied from
Alex's "Rebirth Design System" canvas, version 1.0 (https://claude.ai/artifact/PJLgVz4Q9Awh2ZfmyWfESu). Where they
disagree with the canvas, the canvas wins: copy the canvas files here again and re-run the design-system tests.

`packages/design-system/src/tokens.ts` maps these values onto the package's role names (`bg`, `accent`, `cta` ...)
and `tokens.test.ts` fails if the two drift apart. The earlier direction, Subtropic (D14), stays in `../proposals/`.

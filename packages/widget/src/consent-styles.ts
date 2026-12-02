/**
 * Shadow-root styles for <pulse-consent>. Same token approach as the enquiry widget: --ds-* variables cross the
 * shadow boundary so the client's brand applies, with the Rebirth defaults (D64) as fallbacks.
 *
 * The three buttons are one grid row of equal columns, so they are always the same size. Only "Accept both"
 * is filled (white, like every primary Rebirth button); the other two are neutral with the same border weight.
 * Default pairs meet WCAG AA: white on #101637 is 17.5:1, #23272A on white is 15:1, border #8A8C99 on #101637 is 5.2:1 (3:1 needed).
 * Every transition sits inside prefers-reduced-motion: no-preference.
 */
export const consentCss = /* css */ `
:host { all: initial; display: none; position: fixed; inset-inline: 0; inset-block-end: 0; z-index: 2147483000; padding: 12px; pointer-events: none;
  --c-bg: var(--ds-color-surface, #101637); --c-text: var(--ds-color-text, #fff); --c-muted: var(--ds-color-text-muted, #B3B4BC);
  --c-border: var(--ds-color-border-strong, #8A8C99); --c-strong: var(--ds-color-border-strong, #8A8C99);
  --c-accent: var(--ds-color-cta, #fff); --c-on-accent: var(--ds-color-on-cta, #23272A); --c-tick: var(--ds-color-accent, #0161EF);
  --c-focus: var(--ds-color-focus, #1DCD57); --c-link: var(--ds-color-link, #fff);
  --w: var(--ds-weight-strong, 500);
  font-family: var(--ds-font-body, system-ui, -apple-system, "Segoe UI", sans-serif); font-size: 16px; line-height: 1.5; color: var(--c-text);
}
:host([open]) { display: block; }
*, *::before, *::after { box-sizing: border-box; }
.banner { pointer-events: auto; max-inline-size: 720px; max-block-size: calc(100vh - 24px); max-block-size: calc(100dvh - 24px); overflow: auto; margin-inline: auto; padding: 20px; background: var(--c-bg); color: var(--c-text); border: 1px solid var(--c-strong); border-radius: var(--ds-radius-lg, 16px); }
h2 { margin: 0 0 8px; font-family: var(--ds-font-display, inherit); font-size: 20px; line-height: 1.2; font-weight: var(--ds-heading-weight, 700); text-transform: var(--ds-heading-transform, uppercase); }
p { margin: 0; }
.intro { color: var(--c-text); font-size: 15px; }
a { color: var(--c-link); }
.choices { display: grid; gap: 12px; margin-block: 16px; }
.choice { display: flex; align-items: flex-start; gap: 12px; padding: 12px; border: 1px solid var(--c-border); border-radius: var(--ds-radius-md, 12px); }
.choice input { flex: none; inline-size: 28px; block-size: 28px; margin: 0; accent-color: var(--c-tick); cursor: pointer; }
.choice label { display: block; font-weight: var(--w); cursor: pointer; }
.choice p { color: var(--c-muted); font-size: 14px; }
.buttons { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
button { inline-size: 100%; block-size: 100%; min-block-size: 48px; padding: 8px 6px; border: 2px solid var(--c-strong); border-radius: var(--ds-radius-md, 12px); background: var(--c-bg); color: var(--c-text); font: inherit; font-size: 15px; font-weight: var(--w); line-height: 1.2; text-align: center; cursor: pointer; }
button.primary { background: var(--c-accent); border-color: var(--c-accent); color: var(--c-on-accent); }
:focus-visible { outline: 3px solid var(--c-focus); outline-offset: 2px; }
h2:focus { outline: none; }
h2:focus-visible { outline: 3px solid var(--c-focus); outline-offset: 2px; }
@media (max-width: 380px) { .banner { padding: 16px; } button { font-size: 14px; padding-inline: 4px; } }
@media (prefers-reduced-motion: no-preference) {
  .banner { animation: rise var(--ds-motion-dur-base, 300ms) var(--ds-motion-ease-standard, ease-in-out); }
  button { transition: background-color var(--ds-motion-dur-fast, 200ms), border-color var(--ds-motion-dur-fast, 200ms); }
  @keyframes rise { from { opacity: 0; transform: translateY(12px); } }
}
@media (forced-colors: active) { button.primary { border-width: 4px; } }
`;

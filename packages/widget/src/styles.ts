/**
 * Shadow-root styles. Design-system tokens (--ds-*) cross the shadow boundary on purpose, so each client
 * site's brand applies; fallbacks are the Rebirth defaults (D68: a dark glass card, white text, a white button) for pages without it.
 * `:host { all: initial }` stops the host page's inherited styles leaking in. Units are px/em, not rem.
 * Every transition sits inside prefers-reduced-motion: no-preference.
 */
export const css = /* css */ `
:host { all: initial; display: block; container-type: inline-size;
  --c-page: var(--ds-color-bg, #030620); --c-bg: var(--ds-color-surface, #101637); --c-alt: var(--ds-color-surface-alt, #1C1F36);
  --c-text: var(--ds-color-text, #fff); --c-muted: var(--ds-color-text-muted, #B3B4BC);
  --c-border: var(--ds-color-border, #1C1F36); --c-strong: var(--ds-color-border-strong, #8A8C99);
  --c-accent: var(--ds-color-accent, #0161EF); --c-on-accent: var(--ds-color-on-accent, #fff);
  --c-cta: var(--ds-color-cta, #fff); --c-on-cta: var(--ds-color-on-cta, #23272A); --c-cta-hover: var(--ds-color-cta-hover, #C7C8CE);
  --c-focus: var(--ds-color-focus, #1DCD57); --c-link: var(--ds-color-link, #fff);
  --c-ok-bg: var(--ds-color-success-bg, #0C2B22); --c-ok: var(--ds-color-success-text, #7EE2A0);
  --c-bad-bg: var(--ds-color-danger-bg, #3A1512); --c-bad: var(--ds-color-danger-text, #FFA193);
  --glass: var(--ds-glass-cobalt, linear-gradient(135deg, rgb(111 140 224 / .22), rgb(255 255 255 / .04) 70%));
  --r: var(--ds-radius-xl, 40px); --r-btn: var(--ds-radius-md, 12px); --r-field: var(--ds-radius-lg, 16px);
  --w: var(--ds-weight-strong, 500);
  font-family: var(--ds-font-body, system-ui, -apple-system, "Segoe UI", sans-serif);
  font-size: 16px; line-height: var(--ds-leading-body, 1.5); color: var(--c-text);
}
:host([hidden]) { display: none; }
*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }
/* Glass over the page colour, so the card reads the same on any host page. */
.card { background: var(--glass), var(--c-page); border: 0; border-radius: min(var(--r), 28px); padding: 24px; }
@container (min-width: 560px) { .card { padding: 32px; border-radius: var(--r); } }
.top { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-block-end: 16px; color: var(--c-muted); font-size: 14px; font-weight: var(--w); }
.dots { display: flex; gap: 6px; }
.dot { inline-size: 8px; block-size: 8px; border-radius: 50%; background: var(--c-strong); opacity: .5; }
.dot[data-on] { background: var(--c-text); opacity: 1; }
.chips { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 16px; padding: 0; list-style: none; }
.chip { display: inline-flex; align-items: center; gap: 6px; min-block-size: 32px; padding: 4px 12px; border: 1px solid var(--c-strong); border-radius: var(--ds-radius-sm, 8px); background: var(--c-alt); color: var(--c-text); font: inherit; font-size: 14px; cursor: pointer; }
.chip::after { content: "Edit"; color: var(--c-link); font-weight: var(--w); font-size: 13px; text-decoration: underline; }
h2 { margin: 0 0 16px; font-family: var(--ds-font-display, inherit); font-size: 1.5em; line-height: var(--ds-leading-snug, 1.15); font-weight: var(--ds-heading-weight, 700); text-transform: var(--ds-heading-transform, uppercase); letter-spacing: var(--ds-heading-tracking, -0.01em); outline: none; }
.options { display: grid; gap: 10px; grid-template-columns: 1fr; margin: 0; padding: 0; list-style: none; }
@container (min-width: 480px) { .options { grid-template-columns: 1fr 1fr; } }
.opt { inline-size: 100%; min-block-size: 56px; padding: 12px 16px; text-align: start; border: 2px solid var(--c-strong); border-radius: var(--r-btn); background: var(--c-alt); color: var(--c-text); font: inherit; font-weight: var(--w); cursor: pointer; }
.opt:hover { border-color: var(--c-text); }
.opt[aria-pressed="true"] { border-color: var(--c-accent); background: var(--c-accent); color: var(--c-on-accent); }
.opt:has(.price) { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
.price { flex: none; font-variant-numeric: tabular-nums; }
.note { display: block; font-weight: var(--ds-weight-regular, 400); font-size: 14px; }
.launcher { position: fixed; inset-block-end: max(16px, env(safe-area-inset-bottom)); inset-inline-end: 16px; z-index: 2147483000; }
.window { inline-size: min(600px, 100vw - 32px); max-block-size: min(760px, 100dvh - 32px); padding: 0; border: 0; border-radius: min(var(--r), 28px); background: var(--c-page); color: var(--c-text); overflow: auto; overscroll-behavior: contain; outline: 1px solid var(--c-strong); }
.window::backdrop { background: rgb(0 0 0 / .7); }
.window .card { border: 0; border-radius: 0; box-shadow: none; padding-block-start: 8px; }
.bar { position: sticky; inset-block-start: 0; z-index: 1; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 12px 12px 24px; background: var(--c-page); border-block-end: 1px solid var(--c-strong); }
.title { font-family: var(--ds-font-display, inherit); font-weight: var(--ds-heading-weight, 700); text-transform: var(--ds-heading-transform, uppercase); }
.x { min-block-size: 44px; padding: 0 16px; border: 2px solid var(--c-strong); border-radius: var(--r-btn); background: var(--c-alt); color: var(--c-text); font: inherit; font-weight: var(--w); cursor: pointer; }
@media (max-width: 599px) { .window { inline-size: 100vw; max-inline-size: 100vw; block-size: 100dvh; max-block-size: 100dvh; margin: 0; border-radius: 0; } }
.field { display: grid; gap: 6px; margin-block-end: 16px; }
label, .label { font-weight: var(--w); }
.hint { color: var(--c-muted); font-size: 14px; margin: 0; }
input[type=text], input[type=email], input[type=tel], select, textarea { inline-size: 100%; min-block-size: 48px; padding: 10px 14px; border: 2px solid var(--c-strong); border-radius: var(--r-field); background: var(--c-alt); color: var(--c-text); font: inherit; }
textarea { min-block-size: 96px; resize: vertical; }
input[aria-invalid="true"], select[aria-invalid="true"], textarea[aria-invalid="true"] { border-color: var(--c-bad); }
.check { display: flex; align-items: flex-start; gap: 12px; }
.check input { flex: none; inline-size: 24px; block-size: 24px; margin: 0; accent-color: var(--c-accent); }
.check label { font-weight: 400; }
.error { color: var(--c-bad); font-size: 14px; font-weight: var(--w); margin: 0; }
.alert { padding: 14px 18px; border-radius: var(--r-btn); font-weight: var(--w); margin: 0 0 16px; }
.alert.ok { background: var(--c-ok-bg); color: var(--c-ok); }
.alert.bad { background: var(--c-bad-bg); color: var(--c-bad); }
.estimate strong { display: block; font-size: 1.4em; }
.row { display: grid; gap: 0 16px; }
@container (min-width: 520px) { .row { grid-template-columns: 1fr 1fr; } }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-block-start: 8px; }
.btn { display: inline-flex; align-items: center; justify-content: center; min-block-size: 48px; padding: 0 24px; border: 0; border-radius: var(--r-btn); background: var(--c-cta); color: var(--c-on-cta); font: inherit; font-weight: var(--w); cursor: pointer; }
.btn:hover { background: var(--c-cta-hover); }
.btn[disabled] { opacity: .7; cursor: progress; }
.link { min-block-size: 44px; padding: 0 8px; border: 0; background: none; color: var(--c-link); font: inherit; font-weight: var(--w); text-decoration: underline; cursor: pointer; }
a { color: var(--c-link); }
.hp { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
:focus-visible { outline: 3px solid var(--c-focus); outline-offset: 2px; }
@media (prefers-reduced-motion: no-preference) {
  .step { animation: enter var(--ds-motion-dur-base, 300ms) var(--ds-motion-ease-standard, ease-in-out); }
  .opt, .chip, .btn { transition: background-color var(--ds-motion-dur-fast, 200ms), border-color var(--ds-motion-dur-fast, 200ms), transform var(--ds-motion-dur-fast, 200ms); }
  .opt:active, .btn:active { transform: scale(.98); }
  .window[open] { animation: enter var(--ds-motion-dur-base, 300ms) var(--ds-motion-ease-standard, ease-in-out); }
  @keyframes enter { from { transform: translateY(6px); } }
}
@media (forced-colors: active) { .opt[aria-pressed="true"] { outline: 3px solid CanvasText; } .dot[data-on] { background: CanvasText; } }
`;

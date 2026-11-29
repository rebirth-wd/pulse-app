/**
 * Single source of truth for the design system (D14, Subtropic).
 * Everything else (CSS variables, the Tailwind theme, the JS export) is generated from this file.
 * Values come from design/proposals/b-subtropic/tokens.json. `eucalypt` is exposed as the
 * brand-neutral `secondary` so client themes can override it.
 */

export const colorRoles = [
  "bg", "surface", "surfaceAlt", "text", "textMuted", "border", "borderStrong",
  "link", "accent", "onAccent", "secondary", "cta", "onCta", "focus",
  "successText", "successBg", "warningText", "warningBg", "dangerText", "dangerBg", "infoText", "infoBg",
] as const;
export type ColorRole = (typeof colorRoles)[number];
export type ColorSet = Record<ColorRole, string>;

const status = {
  successText: "#1A5C48", successBg: "#D7EFE6",
  warningText: "#7A4600", warningBg: "#FCE9C9",
  dangerText: "#A12A1A", dangerBg: "#FBE0DA",
  infoText: "#4A2E8F", infoBg: "#E8E0F8",
} as const;

/** Theme layers. `site` is the client-brand default (clients override it); `pulse` is the Rebirth Pulse product brand. */
export const themes = {
  site: {
    bg: "#FAF9FD", surface: "#FFFFFF", surfaceAlt: "#EFEAF8",
    text: "#1E1A2B", textMuted: "#575170", border: "#DCD6E8", borderStrong: "#7F7896",
    link: "#5E3BA8", accent: "#5E3BA8", onAccent: "#FFFFFF", secondary: "#1F6B55",
    cta: "#B93A26", onCta: "#FFFFFF", focus: "#5E3BA8",
    ...status,
  },
  pulse: {
    bg: "#F5F4FA", surface: "#FFFFFF", surfaceAlt: "#ECE9F5",
    text: "#1B1730", textMuted: "#575272", border: "#DEDAEA", borderStrong: "#7D7799",
    link: "#4F33A3", accent: "#4F33A3", onAccent: "#FFFFFF", secondary: "#1F6B55",
    cta: "#4F33A3", onCta: "#FFFFFF", focus: "#4F33A3",
    ...status,
  },
} as const satisfies Record<string, ColorSet>;
export type ThemeName = keyof typeof themes;

export const font = {
  display: "'Bricolage Grotesque', 'Avenir Next', system-ui, sans-serif",
  body: "'Figtree', system-ui, sans-serif",
  mono: "'Figtree', system-ui, sans-serif",
} as const;

/** Type scale, ratio 1.333 from 17px. Keys are scale steps. */
export const text = {
  "-1": "0.85rem", "0": "1.0625rem", "1": "1.333rem", "2": "1.777rem",
  "3": "2.369rem", "4": "3.157rem", "5": "clamp(2.6rem, 7vw, 4.209rem)",
} as const;
export const lineHeight = { tight: "1.02", snug: "1.25", body: "1.55" } as const;

export const space = {
  "1": "4px", "2": "8px", "3": "12px", "4": "16px", "5": "20px",
  "6": "28px", "7": "40px", "8": "56px", "9": "80px", "10": "112px",
} as const;

export const radius = { sm: "8px", md: "14px", lg: "22px", xl: "32px", pill: "999px" } as const;

export const shadow = {
  "1": "0 1px 0 rgb(30 26 43 / 0.06), 0 2px 6px rgb(30 26 43 / 0.06)",
  "2": "0 10px 30px -10px rgb(94 59 168 / 0.30)",
  "3": "0 30px 60px -20px rgb(30 26 43 / 0.35)",
} as const;

export const motion = {
  easeStandard: "cubic-bezier(0.2, 0, 0, 1)",
  easeSpring: "linear(0, 0.35 12%, 0.82 28%, 1.04 42%, 1.02 55%, 1)",
  durFast: "120ms",
  durBase: "220ms",
  durSlow: "420ms",
} as const;

export const tokens = { themes, font, text, lineHeight, space, radius, shadow, motion } as const;
export type Tokens = typeof tokens;

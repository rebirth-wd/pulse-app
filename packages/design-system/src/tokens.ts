/**
 * Single source of truth for the design system (D64, Rebirth; replaces D14 Subtropic).
 * Everything else (CSS variables, the Tailwind theme, the JS export) is generated from this file.
 * Values come from design/rebirth/tokens.json, a copy of Alex's "Rebirth Design System" canvas. The canvas
 * names colours (Midnight, Rebirth Blue, Fog ...); this file maps them onto brand-neutral roles so a client
 * theme can still override any of them in `@layer ds.brand`.
 *
 * Rebirth is a dark system: white text on a Midnight canvas, tinted-glass cards, solid white controls and one
 * Rebirth Blue action per group. Translucent canvas values (White 70, White 10) are stored here already
 * blended over Midnight, so every role is a plain #RRGGBB the contrast tests can measure.
 */

export const colorRoles = [
  "bg", "surface", "surfaceAlt", "text", "textMuted", "border", "borderStrong",
  "link", "accent", "onAccent", "accentText", "secondary", "cta", "onCta", "ctaHover", "focus",
  "successText", "successBg", "warningText", "warningBg", "dangerText", "dangerBg", "infoText", "infoBg",
] as const;
export type ColorRole = (typeof colorRoles)[number];
export type ColorSet = Record<ColorRole, string>;

/** The canvas palette, by its own names. Smoke accents live in glass tints, glows and status colours only. */
export const palette = {
  rebirthBlue: "#0161EF", midnight: "#030620", white: "#FFFFFF", black: "#000000",
  notQuiteBlack: "#23272A", fog: "#C7C8CE",
  ember: "#E96A51", amber: "#E49B35", lime: "#A9DD41", emerald: "#1DCD57",
  sky: "#17A9E0", cobalt: "#6F8CE0", violet: "#8C51A4", orchid: "#CB62A6",
} as const;

// Status pairs: a light tint of a smoke accent on that accent blended into Midnight. All 8:1 or better.
const status = {
  successText: "#7EE2A0", successBg: "#0C2B22",
  warningText: "#F2C078", warningBg: "#2E2210",
  dangerText: "#FFA193", dangerBg: "#3A1512",
  infoText: "#B3C4F7", infoBg: "#151E48",
} as const;

const rebirth = {
  bg: palette.midnight,
  surface: "#101637", // Cobalt 12% over Midnight: solid stand-in for glass (nav, dialogs, inputs)
  surfaceAlt: "#1C1F36", // White 10 over Midnight: input fill, quiet chips
  text: palette.white,
  textMuted: "#B3B4BC", // White 70 over Midnight
  border: "#1C1F36", // White 10 over Midnight: hairlines
  borderStrong: "#8A8C99", // edges that carry meaning (inputs, ghost buttons): 3:1 on every surface and glass tint
  link: palette.white, // links are white and underlined; Rebirth Blue is 3.8:1 on Midnight, so never text
  accent: palette.rebirthBlue, onAccent: palette.white,
  accentText: palette.white, // text-safe stand-in wherever an accent colours text or small icons
  secondary: palette.emerald,
  cta: palette.white, onCta: palette.notQuiteBlack, ctaHover: palette.fog,
  focus: palette.emerald,
  ...status,
} as const;

/**
 * Theme layers. `site` is the client-brand default (clients override it); `pulse` is the Rebirth Pulse product.
 * Both are Rebirth today: the split stays so the product and a client site can diverge again without a rename.
 */
export const themes = { site: rebirth, pulse: rebirth } as const satisfies Record<string, ColorSet>;
export type ThemeName = keyof typeof themes;

export const font = {
  display: "'Oxanium', 'Arial Narrow', Arial, sans-serif",
  body: "'DM Sans', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
  mono: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace",
} as const;

/** Oxanium is 702 only; DM Sans never goes above 500. `transform` and `tracking` apply to every heading. */
export const heading = { weight: "702", transform: "uppercase", tracking: "-0.01em" } as const;
export const weight = { regular: "400", strong: "500" } as const;

/** Type scale from the canvas: caption, body, body-xl, title-sm, heading, heading-lg, display, page-title. */
export const text = {
  "-1": "0.875rem", "0": "1rem", "1": "1.25rem",
  "2": "clamp(1.6875rem, 1.0446rem + 1.3393vw, 2.25rem)",
  "3": "clamp(2rem, 0.5rem + 3.125vw, 3rem)",
  "4": "clamp(2.25rem, 0.8214rem + 2.9762vw, 3.5rem)",
  "5": "clamp(2.25rem, 0.5rem + 5.5vw, 4.5rem)",
} as const;
export const lineHeight = { tight: "1.05", snug: "1.15", body: "1.5" } as const;

/** Steps keep their names; values are the nearest steps of the canvas scale (4 to 128px). */
export const space = {
  "1": "4px", "2": "8px", "3": "12px", "4": "16px", "5": "20px",
  "6": "28px", "7": "40px", "8": "56px", "9": "64px", "10": "128px",
} as const;

/** md = buttons, lg = nav controls and inputs, xl = cards, slab = feature blocks (120px at full size). */
export const radius = {
  sm: "8px", md: "12px", lg: "16px", xl: "40px",
  slab: "clamp(3.5rem, 8.4vw, 7.5rem)", pill: "999px",
} as const;

/** Rebirth is shadowless: depth comes from glass. The tokens stay so existing `var(--ds-shadow-*)` resolve. */
export const shadow = { "1": "none", "2": "none", "3": "none" } as const;

const glassOf = (rgb: string) => `linear-gradient(135deg, rgb(${rgb} / 0.22), rgb(255 255 255 / 0.04) 70%)`;
/** Tinted glass card backgrounds. Rotate them so neighbouring cards never match; text on glass stays white. */
export const glass = {
  cobalt: glassOf("111 140 224"), orchid: glassOf("203 98 166"), sky: glassOf("23 169 224"),
  violet: glassOf("140 81 164"), amber: glassOf("228 155 53"), emerald: glassOf("29 205 87"),
  blur: "10px",
} as const;

/** Button hover glow (a spinning ring outside the edge) and the smoke-colour splatters behind every page. */
export const effect = {
  glowGradient: "conic-gradient(from var(--ds-glow-angle, 0deg), #1DCD57, #CB62A6, #0161EF, #1DCD57)",
  glowRing: "3px",
  glowHalo: "12px",
  canvas: [
    "radial-gradient(22rem 18rem at 8% 6rem, rgb(111 140 224 / 0.20), transparent 70%)",
    "radial-gradient(16rem 14rem at 92% 22rem, rgb(203 98 166 / 0.16), transparent 70%)",
    "radial-gradient(18rem 16rem at 14% 64rem, rgb(23 169 224 / 0.12), transparent 70%)",
    "radial-gradient(20rem 16rem at 88% 96rem, rgb(140 81 164 / 0.18), transparent 70%)",
    "radial-gradient(14rem 12rem at 30% 136rem, rgb(233 106 81 / 0.10), transparent 70%)",
  ].join(", "),
  band: "linear-gradient(90deg, #030620 0%, #0161EF 50%, #030620 100%)",
} as const;

export const motion = {
  easeStandard: "ease-in-out",
  easeSpring: "ease-in-out",
  durFast: "200ms",
  durBase: "300ms",
  durSlow: "400ms",
  durGlow: "4s",
} as const;

export const tokens = { themes, font, heading, weight, text, lineHeight, space, radius, shadow, glass, effect, motion } as const;
export type Tokens = typeof tokens;

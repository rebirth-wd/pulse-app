import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "./contrast.ts";
import { cssVar, toTailwindCss, toTokensCss } from "./generate.ts";
import { colorRoles, font, glass, heading, palette, radius, themes, weight, type ColorRole } from "./tokens.ts";

const repoRoot = join(import.meta.dirname, "..", "..", "..");
const canvas = JSON.parse(readFileSync(join(repoRoot, "design/rebirth/tokens.json"), "utf8"));
const componentsCss = readFileSync(join(import.meta.dirname, "components.css"), "utf8");
const tokensCss = toTokensCss();
const tailwindCss = toTailwindCss();

// [fg, bg, min] — 4.5 text (SC 1.4.3), 3 UI/focus (SC 1.4.11). Mirrors design/proposals/check-contrast.mjs.
const PAIRS: Array<[ColorRole, ColorRole, number]> = [
  ["text", "bg", 4.5], ["text", "surface", 4.5], ["text", "surfaceAlt", 4.5],
  ["textMuted", "bg", 4.5], ["textMuted", "surface", 4.5], ["textMuted", "surfaceAlt", 4.5],
  ["link", "bg", 4.5], ["link", "surface", 4.5], ["secondary", "bg", 4.5],
  ["onCta", "cta", 4.5], ["onCta", "ctaHover", 4.5], ["onCta", "focus", 4.5], ["onAccent", "accent", 4.5],
  // D66: an accent may fail as text on a dark canvas (Rebirth Blue is 3.8:1), so text uses `accentText`
  // and `accent` only has to be visible as a fill or edge.
  ["accentText", "bg", 4.5], ["accentText", "surface", 4.5], ["accentText", "surfaceAlt", 4.5],
  ["accent", "bg", 3], ["accent", "surfaceAlt", 3],
  ["cta", "bg", 3], ["borderStrong", "surface", 3], ["borderStrong", "surfaceAlt", 3], ["borderStrong", "bg", 3],
  ["focus", "bg", 3], ["focus", "surface", 3],
  ["successText", "successBg", 4.5], ["warningText", "warningBg", 4.5],
  ["dangerText", "dangerBg", 4.5], ["infoText", "infoBg", 4.5], ["dangerText", "surface", 4.5],
];

const GLASS_TINTS = {
  cobalt: palette.cobalt, orchid: palette.orchid, sky: palette.sky,
  violet: palette.violet, amber: palette.amber, emerald: palette.emerald,
};
/** `fg` at `alpha` over `bg`, as #RRGGBB. */
const blend = (fg: string, alpha: number, bg: string) =>
  "#" + [1, 3, 5].map((i) => Math.round(parseInt(fg.slice(i, i + 2), 16) * alpha + parseInt(bg.slice(i, i + 2), 16) * (1 - alpha)).toString(16).padStart(2, "0")).join("");

describe("Rebirth canvas (D66)", () => {
  it("copies the palette, fonts, radii and glass tints from the canvas", () => {
    const kebab = (k: string) => k.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
    for (const [name, hex] of Object.entries(palette)) expect(hex, name).toBe((canvas.color[kebab(name)].$value as string).toUpperCase());
    expect(font.display).toContain(canvas.font.display.$value);
    expect(font.body).toContain(canvas.font.text.$value);
    expect(Number(heading.weight)).toBe(canvas.typography.display.$value.fontWeight);
    expect(Number(weight.strong)).toBe(canvas.typography.nav.$value.fontWeight);
    expect(radius.md).toBe(canvas.radius.md.$value);
    expect(radius.lg).toBe(canvas.radius.lg.$value);
    // The canvas writes rgba(r, g, b, a); tokens.ts writes rgb(r g b / a). Compare the numbers.
    const nums = (v: string) => v.match(/[\d.]+/g)!.map(Number);
    for (const name of Object.keys(GLASS_TINTS)) expect(nums(glass[name as keyof typeof GLASS_TINTS]), name).toEqual(nums(canvas.glass[name].$value));
  });
});

describe.each(Object.keys(themes) as Array<keyof typeof themes>)("theme %s", (name) => {
  const set = themes[name];

  it("defines every colour role as #RRGGBB", () => {
    for (const role of colorRoles) expect(set[role], role).toMatch(/^#[0-9A-F]{6}$/i);
  });

  it.each(PAIRS)("%s on %s meets %s:1", (fg, bg, min) => {
    expect(contrastRatio(set[fg], set[bg])).toBeGreaterThanOrEqual(min);
  });

  it("matches Alex's Rebirth Design System canvas (D66)", () => {
    const c = (k: string) => (canvas.color[k].$value as string).toUpperCase();
    expect(set.bg).toBe(c("midnight"));
    expect(set.text).toBe(c("white"));
    expect(set.accent).toBe(c("rebirth-blue"));
    expect(set.cta).toBe(c("white"));
    expect(set.onCta).toBe(c("not-quite-black"));
    expect(set.ctaHover).toBe(c("fog"));
    expect(set.focus).toBe(c("emerald"));
  });

  // Glass is a tint at 22% over the canvas. Text, muted text, error text and meaningful edges must hold on the
  // strongest corner of every tint.
  it.each(Object.entries(GLASS_TINTS))("stays readable on %s glass", (_name, tint) => {
    const corner = blend(tint, 0.22, set.bg);
    expect(contrastRatio(set.text, corner)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(set.textMuted, corner)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(set.dangerText, corner)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(set.borderStrong, corner)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(set.focus, corner)).toBeGreaterThanOrEqual(3);
  });
});

describe("generated CSS", () => {
  it("declares the cascade layer order first", () => {
    expect(tokensCss).toContain("@layer ds.tokens, ds.brand, ds.components;");
  });

  it("emits both theme layers with every colour role", () => {
    const site = tokensCss.slice(tokensCss.indexOf(':root,'), tokensCss.indexOf('[data-theme="pulse"]'));
    const pulse = tokensCss.slice(tokensCss.indexOf('[data-theme="pulse"]'));
    for (const role of colorRoles) {
      expect(site).toContain(`${cssVar("color", role)}: ${themes.site[role]};`);
      expect(pulse).toContain(`${cssVar("color", role)}: ${themes.pulse[role]};`);
    }
  });

  it("zeroes motion durations under prefers-reduced-motion", () => {
    const rm = tokensCss.slice(tokensCss.indexOf("prefers-reduced-motion"));
    expect(rm).toContain("--ds-motion-dur-base: 0ms;");
    expect(rm).toContain("--ds-motion-ease-spring: linear;");
  });

  // Defined = every generated token, plus the properties components.css registers itself with @property.
  const defined = new Set([
    ...[...tokensCss.matchAll(/(--ds-[a-z0-9-]+):/g)].map((m) => m[1]),
    ...[...componentsCss.matchAll(/@property (--ds-[a-z0-9-]+)/g)].map((m) => m[1]),
  ]);
  const used = (css: string) => new Set([...css.matchAll(/var\((--ds-[a-z0-9-]+)\)/g)].map((m) => m[1]));

  it("Tailwind theme maps every colour role onto a defined variable", () => {
    for (const role of colorRoles) expect(tailwindCss).toMatch(new RegExp(`--color-[a-z-]+: var\\(${cssVar("color", role)}\\)`));
    for (const v of used(tailwindCss)) expect(defined, v).toContain(v);
  });

  it("components use only defined tokens and no hard-coded colours", () => {
    for (const v of used(componentsCss)) expect(defined, v).toContain(v);
    expect(componentsCss).not.toMatch(/#[0-9a-f]{3,6}\b/i);
    expect(componentsCss).not.toMatch(/rgb\(/);
  });

  it("components never colour text with the accent fill (D66: it can fail contrast on a dark canvas)", () => {
    expect(componentsCss).not.toMatch(/(?<![-a-z])color: var\(--ds-color-accent\)/);
  });

  it("components follow the Rebirth rules: no fixed weights, no shadows, no pill controls", () => {
    expect(componentsCss).not.toMatch(/font-weight: \d/);
    expect(componentsCss).not.toMatch(/font: \d/);
    expect(componentsCss).not.toMatch(/var\(--ds-shadow-/);
    for (const control of ["ds-button", "ds-chip", "ds-action", "ds-input", "ds-search"]) {
      const rule = componentsCss.slice(componentsCss.indexOf(`.${control} {`));
      expect(rule.slice(0, rule.indexOf("}")), control).not.toContain("--ds-radius-pill");
    }
  });

  it("components switch off all motion under prefers-reduced-motion", () => {
    const rm = componentsCss.slice(componentsCss.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(rm).toContain("transition: none !important");
    expect(rm).toContain("animation: none !important");
    expect(rm).toContain("::view-transition-group(*)");
  });

  it("defines every documented component class", () => {
    const readme = readFileSync(join(import.meta.dirname, "..", "README.md"), "utf8");
    const documented = new Set([...readme.matchAll(/`(ds-[a-z0-9_-]+)`/g)].map((m) => m[1]));
    expect(documented.size).toBeGreaterThan(30);
    for (const cls of documented) expect(componentsCss, cls).toMatch(new RegExp(`\\.${cls}(?![a-z0-9_-])`));
  });
});

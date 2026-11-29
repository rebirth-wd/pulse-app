import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "./contrast.ts";
import { cssVar, toTailwindCss, toTokensCss } from "./generate.ts";
import { colorRoles, themes, type ColorRole } from "./tokens.ts";

const repoRoot = join(import.meta.dirname, "..", "..", "..");
const proposal = JSON.parse(readFileSync(join(repoRoot, "design/proposals/b-subtropic/tokens.json"), "utf8"));
const componentsCss = readFileSync(join(import.meta.dirname, "components.css"), "utf8");
const tokensCss = toTokensCss();
const tailwindCss = toTailwindCss();

// [fg, bg, min] — 4.5 text (SC 1.4.3), 3 UI/focus (SC 1.4.11). Mirrors design/proposals/check-contrast.mjs.
const PAIRS: Array<[ColorRole, ColorRole, number]> = [
  ["text", "bg", 4.5], ["text", "surface", 4.5], ["text", "surfaceAlt", 4.5],
  ["textMuted", "bg", 4.5], ["textMuted", "surface", 4.5], ["textMuted", "surfaceAlt", 4.5],
  ["link", "bg", 4.5], ["link", "surface", 4.5], ["secondary", "bg", 4.5],
  ["onCta", "cta", 4.5], ["onAccent", "accent", 4.5], ["accent", "surfaceAlt", 4.5],
  ["cta", "bg", 3], ["borderStrong", "surface", 3], ["borderStrong", "bg", 3],
  ["focus", "bg", 3], ["focus", "surface", 3],
  ["successText", "successBg", 4.5], ["warningText", "warningBg", 4.5],
  ["dangerText", "dangerBg", 4.5], ["infoText", "infoBg", 4.5], ["dangerText", "surface", 4.5],
];

describe.each(Object.keys(themes) as Array<keyof typeof themes>)("theme %s", (name) => {
  const set = themes[name];

  it("defines every colour role as #RRGGBB", () => {
    for (const role of colorRoles) expect(set[role], role).toMatch(/^#[0-9A-F]{6}$/i);
  });

  it.each(PAIRS)("%s on %s meets %s:1", (fg, bg, min) => {
    expect(contrastRatio(set[fg], set[bg])).toBeGreaterThanOrEqual(min);
  });

  it("matches the approved Subtropic proposal (D14)", () => {
    const src = proposal.color[name] as Record<string, string>;
    for (const [k, v] of Object.entries(src)) {
      const role = (k === "eucalypt" ? "secondary" : k) as ColorRole;
      expect(set[role], k).toBe(v);
    }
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

  const defined = new Set([...tokensCss.matchAll(/(--ds-[a-z0-9-]+):/g)].map((m) => m[1]));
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

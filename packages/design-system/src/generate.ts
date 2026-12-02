import { colorRoles, tokens, type ColorSet, type Tokens } from "./tokens.ts";

/** CSS custom-property prefix. Every token is `--ds-*`. */
export const PREFIX = "ds";
export const LAYER_ORDER = "@layer ds.tokens, ds.brand, ds.components;";

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const stepName = (k: string) => (k.startsWith("-") ? `n${k.slice(1)}` : k);
export const cssVar = (group: string, key: string) => `--${PREFIX}-${group}-${kebab(stepName(key))}`;

const decls = (group: string, obj: Record<string, string>, indent = "    ") =>
  Object.entries(obj).map(([k, v]) => `${indent}${cssVar(group, k)}: ${v};`).join("\n");

const colorDecls = (set: ColorSet) => decls("color", set);

/**
 * tokens.css: two theme layers.
 *  - `:root` / `[data-theme="site"]`: client brand (Rebirth default, D66). Clients override in `@layer ds.brand`.
 *  - `[data-theme="pulse"]`: Rebirth Pulse product brand.
 */
export function toTokensCss(t: Tokens = tokens): string {
  return `/* @rebirth-wd/design-system: generated from src/tokens.ts. Do not edit. */
${LAYER_ORDER}
@layer ds.tokens {
  :root,
  [data-theme="site"] {
    color-scheme: dark;
${colorDecls(t.themes.site)}
  }
  [data-theme="pulse"] {
${colorDecls(t.themes.pulse)}
  }
  :root {
${decls("font", t.font)}
${decls("heading", t.heading)}
${decls("weight", t.weight)}
${decls("text", t.text)}
${decls("leading", t.lineHeight)}
${decls("space", t.space)}
${decls("radius", t.radius)}
${decls("shadow", t.shadow)}
${decls("glass", t.glass)}
${decls("glow", { gradient: t.effect.glowGradient, ring: t.effect.glowRing, halo: t.effect.glowHalo })}
    --ds-canvas: ${t.effect.canvas};
    --ds-band: ${t.effect.band};
${decls("motion", t.motion)}
  }
  @media (prefers-reduced-motion: reduce) {
    :root {
      ${cssVar("motion", "durFast")}: 0ms;
      ${cssVar("motion", "durBase")}: 0ms;
      ${cssVar("motion", "durSlow")}: 0ms;
      ${cssVar("motion", "durGlow")}: 0ms;
      ${cssVar("motion", "easeSpring")}: linear;
    }
  }
}
`;
}

const textNames: Record<string, string> = { "-1": "sm", "0": "base", "1": "lg", "2": "xl", "3": "2xl", "4": "3xl", "5": "hero" };

/** tailwind.css: Tailwind v4 `@theme inline` mapping utilities onto the --ds-* variables, so theme layers still switch at runtime. */
export function toTailwindCss(t: Tokens = tokens): string {
  const lines: string[] = [];
  for (const role of colorRoles) lines.push(`  --color-${kebab(role)}: var(${cssVar("color", role)});`);
  for (const k of Object.keys(t.font)) lines.push(`  --font-${k}: var(${cssVar("font", k)});`);
  for (const k of Object.keys(t.text)) lines.push(`  --text-${textNames[k]}: var(${cssVar("text", k)});`);
  for (const k of Object.keys(t.lineHeight)) lines.push(`  --leading-${k}: var(${cssVar("leading", k)});`);
  for (const k of Object.keys(t.space)) lines.push(`  --spacing-${k}: var(${cssVar("space", k)});`);
  for (const k of Object.keys(t.radius)) lines.push(`  --radius-${k}: var(${cssVar("radius", k)});`);
  for (const k of Object.keys(t.shadow)) lines.push(`  --shadow-${k}: var(${cssVar("shadow", k)});`);
  lines.push(`  --ease-standard: var(${cssVar("motion", "easeStandard")});`);
  lines.push(`  --ease-spring: var(${cssVar("motion", "easeSpring")});`);
  return `/* @rebirth-wd/design-system Tailwind v4 theme: generated. Use after \`@import "tailwindcss";\` and with tokens.css loaded. */
@theme inline {
${lines.join("\n")}
}
`;
}

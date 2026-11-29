// Writes dist/{tokens,tailwind,components,styles}.css from src/tokens.ts. Run after tsup (which cleans dist).
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LAYER_ORDER, toTailwindCss, toTokensCss } from "../src/generate.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
mkdirSync(dist, { recursive: true });
writeFileSync(join(dist, "tokens.css"), toTokensCss());
writeFileSync(join(dist, "tailwind.css"), toTailwindCss());
copyFileSync(join(root, "src", "components.css"), join(dist, "components.css"));
writeFileSync(
  join(dist, "styles.css"),
  `/* @rebirth-wd/design-system: tokens + components. */\n${LAYER_ORDER}\n@import "./tokens.css";\n@import "./components.css";\n`,
);
console.log("design-system: wrote dist/{tokens,tailwind,components,styles}.css");

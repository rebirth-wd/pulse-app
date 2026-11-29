import { defineConfig } from "tsup";

export default defineConfig([
  // npm package: ESM + types. @rebirth-wd/shared stays a dependency (tree-shaken by the site's bundler).
  { entry: ["src/index.ts"], format: ["esm"], dts: true, clean: true, target: "es2022" },
  // CDN build served by the API Worker at /widget/v1/pulse.js: one self-contained minified module.
  { entry: { pulse: "src/cdn.ts" }, format: ["esm"], outDir: "dist/cdn", minify: true, target: "es2022", noExternal: [/.*/], splitting: false },
]);

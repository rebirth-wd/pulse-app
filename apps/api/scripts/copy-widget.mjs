// Copies the widget CDN build into public/ for Workers static assets (D6).
// /widget/v1/pulse.js tracks the latest 0.x/1.x release of major v1; /widget/<version>/pulse.js is immutable.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const pkgPath = require.resolve("@rebirth-wd/pulse-widget/package.json");
const { version } = JSON.parse(readFileSync(pkgPath, "utf8"));
const src = join(dirname(pkgPath), "dist/cdn/pulse.js");
for (const dir of ["v1", version]) {
  mkdirSync(`public/widget/${dir}`, { recursive: true });
  cpSync(src, `public/widget/${dir}/pulse.js`);
}
writeFileSync(
  "public/_headers",
  `/widget/*\n  Access-Control-Allow-Origin: *\n  Cross-Origin-Resource-Policy: cross-origin\n  X-Content-Type-Options: nosniff\n/widget/v1/*\n  Cache-Control: public, max-age=300, stale-while-revalidate=86400\n/widget/${version}/*\n  Cache-Control: public, max-age=31536000, immutable\n`,
);
console.log(`widget ${version} copied to public/widget/{v1,${version}}`);

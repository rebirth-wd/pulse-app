// Host-site stand-in for E2E: serves e2e/site and the design-system CSS on its own origin (cross-origin to the API).
import { createReadStream, existsSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const ds = join(here, "../../../packages/design-system/dist");
const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript" };
const port = Number(process.env.PORT ?? 4400);
createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  const file = path.startsWith("/ds/") ? join(ds, path.slice(4)) : join(here, "site", path === "/" ? "index.html" : path);
  if (req.method === "POST" && path === "/api/contact") return res.writeHead(200, { "content-type": "text/html" }).end("<h1>fallback received</h1>");
  if (!existsSync(file)) return res.writeHead(404).end("not found");
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
}).listen(port, "127.0.0.1", () => console.log(`host site on http://127.0.0.1:${port}`));

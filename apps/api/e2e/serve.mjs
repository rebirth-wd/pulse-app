// Host-site stand-in for E2E: serves e2e/site and the design-system CSS on its own origin (cross-origin to the API).
import { createReadStream, existsSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const ds = join(here, "../../../packages/design-system/dist");
const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript" };
const port = Number(process.env.PORT ?? 4400);

// Stand-in for an AI service that speaks Chat Completions (D39), so E2E never calls a real model. It keeps the
// last request for specs to inspect (GET /ai/last) and fails on purpose when the notes say FAIL_AI.
let lastAi = null;
function fakeAi(req, res) {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const json = (status, body) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (req.headers.authorization !== "Bearer e2e-ai-key") return json(401, { error: { message: "bad key" } });
    lastAi = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const user = lastAi.messages.at(-1).content;
    const text = typeof user === "string" ? user : user.map((p) => p.text ?? "").join(" ");
    if (text.includes("FAIL_AI")) return json(500, { error: { message: "model overloaded" } });
    const name = /first name: (\S+)/.exec(text)?.[1];
    const content = name
      ? `Hi ${name},\n\nThanks for getting in touch. We'd love to talk it through. When suits for a quick call?\n\nCorner Cafe`
      : "## Summer hours\n\nFrom December we open at 7 am.\n\nWe are closed on public holidays.";
    json(200, { choices: [{ message: { role: "assistant", content } }] });
  });
}

createServer((req, res) => {
  if (req.method === "POST" && req.url === "/ai/v1/chat/completions") return fakeAi(req, res);
  if (req.method === "GET" && req.url === "/ai/last") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(lastAi));
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  const file = path.startsWith("/ds/") ? join(ds, path.slice(4)) : join(here, "site", path === "/" ? "index.html" : path);
  if (req.method === "POST" && path === "/api/contact") return res.writeHead(200, { "content-type": "text/html" }).end("<h1>fallback received</h1>");
  if (!existsSync(file)) return res.writeHead(404).end("not found");
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
}).listen(port, "127.0.0.1", () => console.log(`host site on http://127.0.0.1:${port}`));

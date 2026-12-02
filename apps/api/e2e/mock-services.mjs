// Stand-in for outside services in E2E: Resend (email), OpenRouter (AI) and GitHub's "run this workflow" (D70). The local API is pointed here by
// RESEND_BASE_URL and OPENROUTER_BASE_URL, so no test can reach a real service or spend anything.
// GET /sent lists what was received; DELETE /sent clears it.
import { createServer } from "node:http";

const port = Number(process.env.PORT ?? 4401);
/** The suggested reply the fake model writes. No link, 60+ words would be nice but 40+ characters is the rule. */
export const AI_REPLY =
  "Hi Sam,\n\nThanks for your enquiry about a new kitchen in Paddington. We would love to see the space.\n\nWould a short call this week suit you?\n\nKind regards,\nCalder + Vale";

let sent = [];
const json = (res, status, body) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));

createServer((req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  if (req.method === "GET" && path === "/health") return json(res, 200, { ok: true });
  if (req.method === "GET" && path === "/sent") return json(res, 200, sent);
  // For a person running the demo: the "outbox", newest first.
  if (req.method === "GET" && path === "/") {
    const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
    const items = sent
      .filter((s) => s.kind === "email")
      .reverse()
      .map((s) => `<article><h2>${esc(s.body?.subject)}</h2><p>To ${esc(s.body?.to)} · From ${esc(s.body?.from)}</p><pre>${esc(s.body?.text)}</pre></article>`)
      .join("");
    return res
      .writeHead(200, { "content-type": "text/html; charset=utf-8" })
      .end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Demo outbox</title><style>body{font:16px/1.5 system-ui;max-width:720px;margin:32px auto;padding:0 16px}article{border:1px solid #999;border-radius:8px;padding:16px;margin:16px 0}pre{white-space:pre-wrap}</style><h1>Demo outbox</h1><p>Emails the local API "sent". Nothing here went to a real inbox. Refresh to update.</p>${items || "<p>Nothing yet.</p>"}</html>`);
  }
  if (req.method === "DELETE" && path === "/sent") {
    sent = [];
    return json(res, 200, { ok: true });
  }
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    let body = null;
    try {
      body = JSON.parse(raw);
    } catch {
      /* recorded as null */
    }
    const auth = req.headers.authorization ?? null;
    if (req.method === "POST" && path === "/resend/emails") {
      sent.push({ kind: "email", auth, body });
      return json(res, 200, { id: `email_e2e_${sent.length}` });
    }
    if (req.method === "POST" && path === "/openrouter/chat/completions") {
      sent.push({ kind: "ai", auth, body });
      return json(res, 200, { choices: [{ message: { role: "assistant", content: AI_REPLY } }] });
    }
    // "Publish now" (D70): GitHub answers 204 with no body when it accepts a workflow_dispatch.
    const dispatch = /^\/github\/repos\/([^/]+\/[^/]+)\/actions\/workflows\/([^/]+)\/dispatches$/.exec(path);
    if (req.method === "POST" && dispatch) {
      sent.push({ kind: "publish", auth, repo: dispatch[1], workflow: dispatch[2], body });
      return res.writeHead(204).end();
    }
    json(res, 404, { error: "not_found" });
  });
}).listen(port, "127.0.0.1", () => console.log(`mock services on http://127.0.0.1:${port}`));

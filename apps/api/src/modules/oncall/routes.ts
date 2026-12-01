import type { Context } from "hono";
import { esc } from "../../lib/html";
import { withinLimit } from "../../lib/rate-limit";
import type { AppEnv, Bindings, PulseModule } from "../../types";

/**
 * The approve link in an on-call alert email (D60). The agent itself runs in GitHub Actions (apps/oncall); this
 * is only the page its emailed link opens, so approving takes a tap instead of a signed-in GitHub reply.
 *
 * The link carries a comment id, an option number and a random key. The agent's comment on the incident issue
 * holds the SHA-256 of that key, the options and the expiry. This page reads that one comment from GitHub,
 * checks it was written by the workflows' bot, that the key matches, and that the proposal is still open, then
 * shows what will happen. Only the POST (the button) acts, so a mail scanner that opens links runs nothing. The
 * POST starts the on-call workflow, which checks everything again before doing anything.
 *
 * No database, no cron, no queue. Off until the Worker secret ONCALL_GITHUB_TOKEN exists (a fine-grained token:
 * this repository only, Actions read and write); without it the page says how to approve on GitHub instead.
 */
const BOT = "github-actions[bot]";
const WORKFLOW = "oncall.yml";
const MARKER = /<!-- oncall:proposal ([A-Za-z0-9_-]+) -->/;

interface Proposal {
  v: number;
  status: string;
  expiresAt: string;
  keyHash: string;
  options: Array<{ n: number; label: string; detail: string }>;
}

type Found =
  | { state: "ok"; label: string; detail: string; issue: number; issueUrl: string; expiresAt: string }
  | { state: "invalid" | "expired" | "used" | "not_configured" | "unavailable" };

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function github(env: Bindings, path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`https://api.github.com/repos/${env.ONCALL_REPO}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${env.ONCALL_GITHUB_TOKEN}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "pulse-oncall", ...(init.body ? { "content-type": "application/json" } : {}) },
  });
}

export function decodeProposal(body: string | null | undefined): Proposal | null {
  const m = MARKER.exec(body ?? "");
  if (!m) return null;
  try {
    const bin = atob(m[1]!.replace(/-/g, "+").replace(/_/g, "/"));
    const p = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0)))) as Proposal;
    return p && p.v === 1 && Array.isArray(p.options) && typeof p.keyHash === "string" && typeof p.expiresAt === "string" ? p : null;
  } catch {
    return null;
  }
}

async function find(env: Bindings, c: string, o: string, k: string): Promise<Found> {
  if (!/^\d{1,20}$/.test(c) || !/^\d{1,2}$/.test(o) || !/^[A-Za-z0-9_-]{43}$/.test(k)) return { state: "invalid" };
  if (!env.ONCALL_GITHUB_TOKEN || !env.ONCALL_REPO) return { state: "not_configured" };
  const res = await github(env, `/issues/comments/${c}`);
  if (res.status === 404) return { state: "invalid" };
  if (!res.ok) return { state: "unavailable" };
  const comment = (await res.json()) as { body?: string; html_url?: string; issue_url?: string; user?: { login?: string; type?: string } };
  // Anyone can comment on a public repository: only the workflows' own bot can make a proposal.
  if (comment.user?.login !== BOT || comment.user.type !== "Bot") return { state: "invalid" };
  const p = decodeProposal(comment.body);
  if (!p || !sameText(hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(k))), p.keyHash)) return { state: "invalid" };
  const option = p.options.find((x) => x.n === Number(o));
  if (!option) return { state: "invalid" };
  if (p.status !== "pending") return { state: "used" };
  if (!(Date.parse(p.expiresAt) > Date.now())) return { state: "expired" };
  return { state: "ok", label: option.label, detail: option.detail, issue: Number(comment.issue_url?.split("/").pop()), issueUrl: comment.html_url ?? "", expiresAt: p.expiresAt };
}

function page(c: Context<AppEnv>, status: 200 | 400 | 410 | 429 | 502 | 503, title: string, bodyHtml: string): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} · Pulse on-call</title>
<style>body{font:1rem/1.5 system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem;color:#1a1a1a;background:#fff}h1{font-size:1.4rem}button{font:inherit;font-weight:600;padding:.75rem 1.25rem;border:0;border-radius:.5rem;background:#0b5c4a;color:#fff;cursor:pointer}button:focus-visible,a:focus-visible{outline:3px solid #1a1a1a;outline-offset:2px}.note{color:#444}@media(prefers-color-scheme:dark){body{background:#111;color:#eee}.note{color:#bbb}a{color:#8fd}button:focus-visible,a:focus-visible{outline-color:#fff}}</style></head>
<body><main><h1>${esc(title)}</h1>${bodyHtml}</main></body></html>`;
  return c.html(html, status, {
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-robots-tag": "noindex",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
  });
}

function problem(c: Context<AppEnv>, state: Exclude<Found["state"], "ok">): Response {
  const incidents = c.env.ONCALL_REPO ? `<p><a href="https://github.com/${esc(c.env.ONCALL_REPO)}/issues?q=is%3Aissue+label%3Aoncall">Open the incidents on GitHub</a></p>` : "";
  switch (state) {
    case "not_configured":
      return page(c, 503, "Approve on GitHub instead", `<p>One-tap approval is not switched on yet. Open the incident on GitHub and reply <strong>approve</strong>; replying to GitHub's notification email with the word approve works too.</p>${incidents}`);
    case "expired":
      return page(c, 410, "This link has run out", `<p>Nothing was run. Things may have changed since the alert; the next alert carries fresh options.</p>${incidents}`);
    case "used":
      return page(c, 410, "Already answered", `<p>This alert was already approved or dismissed. Each one can be used once. The incident shows what happened.</p>${incidents}`);
    case "unavailable":
      return page(c, 502, "GitHub could not be reached", `<p>Nothing was run. Try again in a minute, or reply <strong>approve</strong> on the incident.</p>${incidents}`);
    default:
      return page(c, 400, "This link is not valid", `<p>Nothing was run. Use the link from the latest alert email, or reply <strong>approve</strong> on the incident.</p>${incidents}`);
  }
}

const limited = async (c: Context<AppEnv>) => !(await withinLimit(c.env, c.env.ONCALL_LIMITER, c.req.header("cf-connecting-ip") ?? "unknown"));
const tooMany = (c: Context<AppEnv>) => page(c, 429, "Too many tries", "<p>Wait a minute and open the link again.</p>");

export const oncall: PulseModule = {
  name: "oncall",
  routes(app) {
    app.get("/oncall/approve", async (c) => {
      if (await limited(c)) return tooMany(c);
      const { c: id = "", o = "", k = "" } = c.req.query();
      const found = await find(c.env, id, o, k);
      if (found.state !== "ok") return problem(c, found.state);
      return page(
        c,
        200,
        `Approve: ${found.label}?`,
        `<p>${esc(found.detail)}</p><p class="note">Incident #${found.issue}. Nothing has been run yet.</p>
<form method="post" action="/v1/oncall/approve"><input type="hidden" name="c" value="${esc(id)}"><input type="hidden" name="o" value="${esc(o)}"><input type="hidden" name="k" value="${esc(k)}"><button type="submit">Yes, run it</button></form>
<p><a href="${esc(found.issueUrl)}">Read the alert first</a>. To leave it, close this page.</p>`,
      );
    });

    app.post("/oncall/approve", async (c) => {
      if (await limited(c)) return tooMany(c);
      const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
      const [id, o, k] = ["c", "o", "k"].map((f) => (typeof form[f] === "string" ? (form[f] as string) : ""));
      const found = await find(c.env, id!, o!, k!);
      if (found.state !== "ok") return problem(c, found.state);
      const started = await github(c.env, `/actions/workflows/${WORKFLOW}/dispatches`, { method: "POST", body: JSON.stringify({ ref: "main", inputs: { event: "approve", comment_id: id, option: o } }) });
      if (!started.ok) {
        console.error("oncall: could not start the workflow", started.status);
        return problem(c, "unavailable");
      }
      return page(c, 200, "Approved", `<p>${esc(found.label)}: starting now. It takes a minute or two. The result is written on the incident and emailed where alert emails are on.</p><p><a href="${esc(found.issueUrl)}">Open the incident</a></p>`);
    });
  },
};

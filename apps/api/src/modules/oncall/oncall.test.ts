import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app";
import type { Bindings } from "../../types";
import { decodeProposal, oncall } from "./routes";

const REPO = "rebirth-wd/pulse-app";
const KEY = "k".repeat(43);
const OTHER_KEY = "z".repeat(43);
const sha256 = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
/** The same marker apps/oncall/src/proposal.ts writes: base64url of the proposal's JSON in an HTML comment. */
const marker = (p: unknown) => `<!-- oncall:proposal ${Buffer.from(JSON.stringify(p), "utf8").toString("base64url")} -->`;

async function proposal(over: Record<string, unknown> = {}) {
  return {
    v: 1,
    id: "12-abc",
    kind: "site_down",
    createdAt: "2026-12-01T00:00:00Z",
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    status: "pending",
    keyHash: await sha256(KEY),
    options: [
      { n: 1, label: "Roll the API back <fast>", detail: "Points the Worker at the version before the last release.", recommended: true, action: { type: "rollback_worker" } },
      { n: 2, label: "Release the API again from main", detail: "Runs deploy-api.yml.", recommended: false, action: { type: "run_deploy" } },
    ],
    ...over,
  };
}

interface Call {
  url: string;
  method: string;
  auth: string | null;
  body: unknown;
}
function github(comment: { body: string; login?: string; type?: string } | 404 | 500, dispatchStatus = 204) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push({ url, method: init?.method ?? "GET", auth: new Headers(init?.headers).get("authorization"), body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
    if (url === `https://api.github.com/repos/${REPO}/issues/comments/555`) {
      if (typeof comment === "number") return new Response("{}", { status: comment });
      return Response.json({ body: comment.body, html_url: `https://github.com/${REPO}/issues/12#issuecomment-555`, issue_url: `https://api.github.com/repos/${REPO}/issues/12`, user: { login: comment.login ?? "github-actions[bot]", type: comment.type ?? "Bot" } });
    }
    if (url === `https://api.github.com/repos/${REPO}/actions/workflows/oncall.yml/dispatches`) return new Response(null, { status: dispatchStatus });
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch);
  return calls;
}

const app = createApp([oncall]);
const env = { ONCALL_REPO: REPO, ONCALL_GITHUB_TOKEN: "github_pat_test" } as Bindings;
const open = (q: string, e: Bindings = env) => app.request(`/v1/oncall/approve?${q}`, {}, e);
const press = (fields: Record<string, string>, e: Bindings = env) => app.request("/v1/oncall/approve", { method: "POST", body: new URLSearchParams(fields) }, e);
const LINK = `c=555&o=1&k=${KEY}`;

afterEach(() => vi.unstubAllGlobals());

describe("on-call approve link", () => {
  it("opening the link shows what will happen and runs nothing", async () => {
    const calls = github({ body: `### On-call\n${marker(await proposal())}` });
    const res = await open(LINK);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<h1>Approve: Roll the API back &lt;fast&gt;?</h1>");
    expect(html).toContain("Points the Worker at the version before the last release.");
    expect(html).toContain("Incident #12. Nothing has been run yet.");
    expect(html).toContain(`<form method="post" action="/v1/oncall/approve"><input type="hidden" name="c" value="555"><input type="hidden" name="o" value="1"><input type="hidden" name="k" value="${KEY}">`);
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
    expect(calls[0]!.auth).toBe("Bearer github_pat_test");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
  });

  it("pressing the button starts the on-call workflow with the comment and the option, and nothing else", async () => {
    const calls = github({ body: marker(await proposal()) });
    const res = await press({ c: "555", o: "2", k: KEY });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Release the API again from main: starting now.");
    expect(calls.at(-1)).toEqual({ url: `https://api.github.com/repos/${REPO}/actions/workflows/oncall.yml/dispatches`, method: "POST", auth: "Bearer github_pat_test", body: { ref: "main", inputs: { event: "approve", comment_id: "555", option: "2" } } });
  });

  it.each([
    ["a wrong key", () => proposal(), `c=555&o=1&k=${OTHER_KEY}`, 400, "This link is not valid"],
    ["an option that is not offered", () => proposal(), `c=555&o=3&k=${KEY}`, 400, "This link is not valid"],
    ["a link that has run out", () => proposal({ expiresAt: new Date(Date.now() - 1000).toISOString() }), LINK, 410, "This link has run out"],
    ["an alert already approved", () => proposal({ status: "approved" }), LINK, 410, "Already answered"],
    ["an alert already dismissed", () => proposal({ status: "dismissed" }), LINK, 410, "Already answered"],
    ["a proposal of another version", () => proposal({ v: 2 }), LINK, 400, "This link is not valid"],
  ])("%s runs nothing, by link or by button", async (_name, make, query, status, title) => {
    const calls = github({ body: marker(await make()) });
    const res = await open(query);
    expect(res.status).toBe(status);
    expect(await res.text()).toContain(`<h1>${title}</h1>`);
    const posted = await press(Object.fromEntries(new URLSearchParams(query)));
    expect(posted.status).toBe(status);
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("a proposal counts only in a comment written by the workflows' bot", async () => {
    for (const who of [{ login: "stranger", type: "User" }, { login: "github-actions[bot]", type: "User" }, { login: "evil[bot]", type: "Bot" }]) {
      const calls = github({ body: marker(await proposal()), ...who });
      expect((await press({ c: "555", o: "1", k: KEY })).status).toBe(400);
      expect(calls.every((c) => c.method === "GET")).toBe(true);
    }
  });

  it("malformed links are refused before GitHub is asked anything", async () => {
    const calls = github(404);
    for (const q of ["", "c=555&o=1", `c=abc&o=1&k=${KEY}`, `c=555&o=1&k=${KEY}x`, `c=555&o=1&k=${"k".repeat(42)}`, `c=555/../../x&o=1&k=${KEY}`, `c=555&o=-1&k=${KEY}`]) expect((await open(q)).status).toBe(400);
    expect((await press({ c: "555" })).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("a comment that does not exist, or has no proposal, is not valid", async () => {
    github(404);
    expect((await open(LINK)).status).toBe(400);
    github({ body: "just a comment" });
    expect((await open(LINK)).status).toBe(400);
  });

  it("says so when GitHub cannot be reached or refuses to start the workflow", async () => {
    github(500);
    expect((await open(LINK)).status).toBe(502);
    github({ body: marker(await proposal()) }, 403);
    const res = await press({ c: "555", o: "1", k: KEY });
    expect(res.status).toBe(502);
    expect(await res.text()).toContain("Nothing was run.");
  });

  it("without the token it explains how to approve on GitHub and asks GitHub nothing", async () => {
    const calls = github({ body: marker(await proposal()) });
    for (const e of [{ ONCALL_REPO: REPO }, { ONCALL_GITHUB_TOKEN: "x" }, {}] as Bindings[]) {
      const res = await open(LINK, e);
      expect(res.status).toBe(503);
      expect(await res.text()).toContain("reply <strong>approve</strong>");
      expect((await press({ c: "555", o: "1", k: KEY }, e)).status).toBe(503);
    }
    expect(calls).toEqual([]);
  });

  it("is rate limited per visitor address", async () => {
    const calls = github({ body: marker(await proposal()) });
    const keys: string[] = [];
    const limited = { ...env, ONCALL_LIMITER: { limit: async ({ key }: { key: string }) => (keys.push(key), { success: false }) } } as unknown as Bindings;
    const res = await app.request(`/v1/oncall/approve?${LINK}`, { headers: { "cf-connecting-ip": "203.0.113.9" } }, limited);
    expect(res.status).toBe(429);
    expect((await press({ c: "555", o: "1", k: KEY }, limited)).status).toBe(429);
    expect(keys).toEqual(["203.0.113.9", "unknown"]);
    expect(calls).toEqual([]);
  });

  it("reads the marker format the agent writes", async () => {
    const p = await proposal();
    expect(decodeProposal(`text\n${marker(p)}`)).toMatchObject({ v: 1, status: "pending", keyHash: p.keyHash });
    expect(decodeProposal("<!-- oncall:proposal !!! -->")).toBeNull();
    expect(decodeProposal(null)).toBeNull();
  });
});

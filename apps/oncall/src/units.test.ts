import { describe, expect, it } from "vitest";
import { aiAssess, AssessmentSchema, buildPrompt, costUsd, SYSTEM, type ModelClient } from "./ai.ts";
import { brisbane } from "./alert.ts";
import { toEvent } from "./cli.ts";
import { Cloudflare } from "./cloudflare.ts";
import { AI_MAX_OUTPUT_TOKENS, loadConfig, readSetting, worstCaseCallUsd } from "./config.ts";
import { parseDownTargets } from "./facts.ts";
import { GitHub, GitHubError } from "./github.ts";
import { decodeMarker, encodeMarker, keyMatches, newKey, parseCommand } from "./proposal.ts";
import { run } from "./testing.ts";
import type { Facts, Option, Proposal, Signal } from "./types.ts";

describe("commands", () => {
  it.each([
    ["approve", { verb: "approve", option: null }],
    ["  /Approve  ", { verb: "approve", option: null }],
    ["approved.", { verb: "approve", option: null }],
    ["approve 2", { verb: "approve", option: 2 }],
    ["Approve #3\n\n> quoted alert text\n> approve 1", { verb: "approve", option: 3 }],
    ["\n\ndismiss\n--\nAlex", { verb: "dismiss" }],
  ])("%j", (body, want) => expect(parseCommand(body)).toEqual(want));

  it.each(["", "approve everything", "do not approve", "I approve", "dismiss 2", "approve 2 3", "> approve", "approve now", null])("%j is not a command", (body) => expect(parseCommand(body)).toBeNull());
});

describe("proposal marker", () => {
  const p: Proposal = { v: 1, id: "1-x", kind: "drill", createdAt: "2026-12-01T00:00:00Z", expiresAt: "2026-12-01T12:00:00Z", status: "pending", keyHash: "h", options: [{ n: 1, label: "A --> label", detail: "d", recommended: true, action: { type: "drill_noop" } }] };

  it("round-trips, even when the text holds what would end an HTML comment", () => {
    const marker = encodeMarker(p);
    expect(marker.slice(4, -3)).not.toContain("-->");
    expect(decodeMarker(`text\n${marker}\nmore`)).toEqual(p);
  });
  it("rejects anything that is not a version 1 proposal", () => {
    expect(decodeMarker("<!-- oncall:proposal bm90IGpzb24 -->")).toBeNull();
    expect(decodeMarker(encodeMarker({ ...p, v: 2 } as unknown as Proposal))).toBeNull();
    expect(decodeMarker("no marker")).toBeNull();
  });
  it("a key matches only its own hash", () => {
    const a = newKey();
    expect(a.key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(keyMatches(a.key, a.keyHash)).toBe(true);
    expect(keyMatches(newKey().key, a.keyHash)).toBe(false);
    expect(keyMatches(a.key, "short")).toBe(false);
  });
});

describe("config", () => {
  it("defaults: on, the repository owner approves and is notified, the model off, no email", () => {
    const c = loadConfig({ GITHUB_REPOSITORY: "rebirth-wd/pulse-app" });
    expect(c).toMatchObject({ mode: "on", notify: "rebirth-wd", approvers: ["rebirth-wd"], approvalHours: 12, ai: { on: false, model: "claude-haiku-5-5", maxPerMonth: 100 }, email: { to: "" } });
  });
  it("reads a Worker's name and address from its wrangler config, whatever they are", () => {
    const jsonc = `{\n  // "name": "in-a-comment-after",\n  "$schema": "x",\n  "name": "pulse-app-api",\n  "ratelimits": [{ "name": "OTHER" }],\n  "vars": { "PUBLIC_API_URL": "https://pulse-app-api.example.workers.dev" }\n}`;
    expect(readSetting(jsonc.replace(/^\s*\/\/.*$/m, ""), "name")).toBe("pulse-app-api");
    expect(readSetting(jsonc, "PUBLIC_API_URL")).toBe("https://pulse-app-api.example.workers.dev");
    expect(readSetting("{}", "name")).toBeNull();
  });
  it("the real wrangler configs give a Worker name and the API's address", async () => {
    const { readFile } = await import("node:fs/promises");
    const api = await readFile(new URL("../../api/wrangler.jsonc", import.meta.url), "utf8");
    const dash = await readFile(new URL("../../dashboard/wrangler.jsonc", import.meta.url), "utf8");
    expect(readSetting(api, "name")).toMatch(/^[a-z0-9-]+$/);
    expect(readSetting(dash, "name")).toMatch(/^[a-z0-9-]+$/);
    expect(readSetting(api, "name")).not.toBe(readSetting(dash, "name"));
    expect(readSetting(api, "PUBLIC_API_URL")).toMatch(/^https:\/\//);
  });
  it("one model call cannot cost more than a third of a cent, so 100 a month cannot pass 30 cents", () => {
    expect(worstCaseCallUsd()).toBeCloseTo(0.003, 6);
    expect(worstCaseCallUsd() * 100).toBeLessThanOrEqual(0.3 + 1e-9);
  });
});

describe("uptime issue", () => {
  it("reads the names and addresses the uptime check wrote", () => {
    const body = "These did not answer after 3 tries:\n\n- API: https://a.test/v1/health\n- Widget script: https://a.test/widget/v1/pulse.js\n\nWhat to do: docs/RUNBOOKS.md, \"Something is down\". Run: https://github.com/x/y/actions/runs/1";
    expect(parseDownTargets(body)).toEqual([{ name: "API", url: "https://a.test/v1/health" }, { name: "Widget script", url: "https://a.test/widget/v1/pulse.js" }]);
    expect(parseDownTargets(null)).toEqual([]);
  });
  it("matches the text scripts/uptime.sh really writes", async () => {
    const { readFile } = await import("node:fs/promises");
    const sh = await readFile(new URL("../../../scripts/uptime.sh", import.meta.url), "utf8");
    expect(sh).toContain(`down="$down- $name: $url"$'\\n'`);
    expect(sh).toContain('TITLE="Site down: the uptime check failed"');
  });
});

describe("times", () => {
  it("are shown in Brisbane time", () => {
    expect(brisbane("2026-11-30T22:15:00Z")).toBe("Tue 1 Dec, 8:15 am Brisbane");
    expect(brisbane("2026-12-01T02:00:00Z")).toBe("Tue 1 Dec, 12:00 pm Brisbane");
  });
});

describe("workflow events", () => {
  it("maps what GitHub sends to what the agent handles", () => {
    expect(toEvent("workflow_run", { workflow_run: run("ci.yml") }, "x")).toMatchObject({ type: "workflow_run" });
    expect(toEvent("issue_comment", { issue: { number: 4, labels: [{ name: "oncall" }] }, comment: { body: "approve", user: { login: "a" } } }, "x")).toEqual({ type: "comment", issueNumber: 4, labels: ["oncall"], commentBody: "approve", author: "a" });
    expect(toEvent("issue_comment", { issue: { number: 4, labels: [], pull_request: {} }, comment: { body: "approve", user: { login: "a" } } }, "x")).toBeNull();
    expect(toEvent("workflow_dispatch", { inputs: { event: "drill" } }, "alex")).toEqual({ type: "drill" });
    expect(toEvent("workflow_dispatch", { inputs: { event: "approve", comment_id: "123", option: "2" } }, "alex")).toEqual({ type: "approve", commentId: 123, option: 2, actor: "alex" });
    expect(toEvent("workflow_dispatch", { inputs: { event: "approve", comment_id: "1; rm", option: "2" } }, "alex")).toBeNull();
    expect(toEvent("push", {}, "x")).toBeNull();
  });
});

describe("Cloudflare", () => {
  const calls: Array<{ url: string; method: string; body: unknown; auth: string | null }> = [];
  const cf = (answer: () => Response) =>
    new Cloudflare("cf-token", "acct", (async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined, auth: new Headers(init?.headers).get("authorization") });
      return answer();
    }) as typeof fetch);

  it("lists deployments newest first and leaves a split deployment without a version", async () => {
    const list = await cf(() =>
      Response.json({
        success: true,
        result: {
          deployments: [
            { id: "old", created_on: "2026-11-01T00:00:00Z", versions: [{ version_id: "v1", percentage: 100 }], annotations: { "workers/message": "first" } },
            { id: "new", created_on: "2026-12-01T00:00:00Z", versions: [{ version_id: "v2", percentage: 50 }, { version_id: "v3", percentage: 50 }] },
          ],
        },
      }),
    ).deployments("pulse-app-api");
    expect(list).toEqual([
      { id: "new", createdOn: "2026-12-01T00:00:00Z", versionId: null, message: null },
      { id: "old", createdOn: "2026-11-01T00:00:00Z", versionId: "v1", message: "first" },
    ]);
    expect(calls.at(-1)).toMatchObject({ url: "https://api.cloudflare.com/client/v4/accounts/acct/workers/scripts/pulse-app-api/deployments", method: "GET", auth: "Bearer cf-token" });
  });
  it("a rollback sends all traffic to one earlier version, with a note", async () => {
    await cf(() => Response.json({ success: true, result: { id: "dep" } })).rollback("pulse-app-api", "v1", "On-call rollback, incident #3");
    expect(calls.at(-1)).toMatchObject({ method: "POST", body: { strategy: "percentage", versions: [{ version_id: "v1", percentage: 100 }], annotations: { "workers/message": "On-call rollback, incident #3" } } });
  });
  it("reports Cloudflare's own error", async () => {
    await expect(cf(() => Response.json({ success: false, errors: [{ code: 10000, message: "Authentication error" }] }, { status: 403 })).deployments("w")).rejects.toThrow("Authentication error [code: 10000]");
    await expect(cf(() => new Response("<html>", { status: 502 })).deployments("w")).rejects.toThrow("HTTP 502");
  });
});

describe("GitHub", () => {
  it("sends the token, reads failed steps, and reports a refusal", async () => {
    const seen: Array<{ url: string; method: string; auth: string | null }> = [];
    const gh = new GitHub("gh-token", "o/r", (async (url: string, init?: RequestInit) => {
      seen.push({ url, method: init?.method ?? "GET", auth: new Headers(init?.headers).get("authorization") });
      if (url.endsWith("/jobs?per_page=50")) return Response.json({ jobs: [{ name: "deploy", conclusion: "failure", steps: [{ name: "Checkout", conclusion: "success" }, { name: "Smoke test", conclusion: "failure" }] }, { name: "audit", conclusion: "failure" }, { name: "ok", conclusion: "success" }] });
      if (url.includes("/dispatches")) return new Response(null, { status: 204 });
      if (url.includes("/labels/")) return new Response("{}", { status: 404 });
      return new Response('{"message":"Resource not accessible by integration"}', { status: 403 });
    }) as typeof fetch);
    expect(await gh.failedSteps(9)).toEqual(["deploy > Smoke test", "audit"]);
    await gh.dispatch("deploy-api.yml", "main");
    await gh.removeLabel(1, "oncall:awaiting-approval"); // already gone is fine
    expect(seen.at(-2)).toEqual({ url: "https://api.github.com/repos/o/r/actions/workflows/deploy-api.yml/dispatches", method: "POST", auth: "Bearer gh-token" });
    expect(seen.at(-1)!.url).toBe("https://api.github.com/repos/o/r/issues/1/labels/oncall%3Aawaiting-approval");
    await expect(gh.rerunFailedJobs(9)).rejects.toBeInstanceOf(GitHubError);
  });
});

describe("model assessment", () => {
  const signal: Signal = { kind: "site_down", title: "t", headline: "The uptime check found something not answering." };
  const facts: Facts = { probes: [{ name: "API", url: "https://a.test", up: false, status: 503 }], elsewhere: [], services: [], providers: [], failedSteps: [] };
  const options: Option[] = [{ n: 1, label: "Roll back", detail: "d", recommended: true, action: { type: "run_deploy", workflow: "deploy-api.yml" } }];
  const input = { signal, facts, options, runbooks: "# Runbooks" };
  const usage = { input_tokens: 4000, output_tokens: 500, cache_read_input_tokens: null, cache_creation_input_tokens: null };
  const good = { summary: " The API is down. ", likely_cause: "A release.", recommended_option: 1, next_steps: ["a", "b", "c", "d", "e"] };

  function client(answer: () => Awaited<ReturnType<ModelClient["messages"]["parse"]>>) {
    const sent: Array<Record<string, unknown>> = [];
    const make = async (apiKey: string) => ({
      client: { messages: { parse: async (p: Record<string, unknown>) => (sent.push({ ...p, apiKey }), answer()) } },
      format: { type: "json_schema" },
      describe: () => "the service could not be reached",
    });
    return { sent, make };
  }

  it("asks the cheap model, at low effort, with a hard cap on the reply, and prices the answer", async () => {
    const c = client(() => ({ parsed_output: good, stop_reason: "end_turn", usage }));
    const r = await aiAssess({ apiKey: "sk-test", model: "claude-haiku-5-5" }, input, c.make);
    expect(c.sent[0]).toMatchObject({ apiKey: "sk-test", model: "claude-haiku-5-5", max_tokens: AI_MAX_OUTPUT_TOKENS, system: SYSTEM, output_config: { effort: "low", format: { type: "json_schema" } } });
    expect(c.sent[0]).not.toHaveProperty("temperature");
    expect(c.sent[0]).not.toHaveProperty("thinking");
    expect(r).toEqual({
      called: true,
      recommended: 1,
      assessment: { source: "ai", summary: "The API is down.", likelyCause: "A release.", nextSteps: ["a", "b", "c", "d"], usage: { model: "claude-haiku-5-5", inputTokens: 4000, outputTokens: 500, costUsd: 0.00065 } },
    });
    expect(costUsd(1_000_000, 1_000_000)).toBeCloseTo(0.6);
  });
  it("the prompt holds the runbooks, the facts and the numbered options, and nothing else", () => {
    const prompt = buildPrompt(input);
    expect(prompt).toContain("<runbooks>\n# Runbooks\n</runbooks>");
    expect(prompt).toContain('"status": 503');
    expect(prompt).toContain("1. Roll back: d");
    expect(buildPrompt({ ...input, options: [] })).toContain("None. This incident is alert-only.");
  });
  it("an option the model made up is dropped: it recommends nothing", async () => {
    const c = client(() => ({ parsed_output: { ...good, recommended_option: 9 }, stop_reason: "end_turn", usage }));
    expect((await aiAssess({ apiKey: "k", model: "m" }, input, c.make)).recommended).toBeNull();
  });
  it.each(["refusal", "max_tokens"])("a %s is not used, and counts as a call", async (stop_reason) => {
    const c = client(() => ({ parsed_output: stop_reason === "refusal" ? null : good, stop_reason, usage }));
    expect(await aiAssess({ apiKey: "k", model: "m" }, input, c.make)).toEqual({ assessment: null, called: true });
  });
  it("a failed call is not used, and counts as a call", async () => {
    const c = client(() => {
      throw new Error("boom");
    });
    expect(await aiAssess({ apiKey: "k", model: "m" }, input, c.make)).toEqual({ assessment: null, called: true });
  });
  it("a prompt past the spend limit is never sent, and never cut short", async () => {
    const c = client(() => ({ parsed_output: good, stop_reason: "end_turn", usage }));
    expect(await aiAssess({ apiKey: "k", model: "m" }, { ...input, runbooks: "x".repeat(60_000) }, c.make)).toEqual({ assessment: null, called: false });
    expect(c.sent).toHaveLength(0);
  });
  it("the reply schema is one the SDK can turn into a JSON schema for the real client", async () => {
    const { zodOutputFormat } = await import("@anthropic-ai/sdk/helpers/zod");
    const format = zodOutputFormat(AssessmentSchema) as unknown as { type: string; schema: { required: string[]; additionalProperties: boolean } };
    expect(format.type).toBe("json_schema");
    expect(format.schema.required.sort()).toEqual(["likely_cause", "next_steps", "recommended_option", "summary"]);
    expect(format.schema.additionalProperties).toBe(false);
  });
});

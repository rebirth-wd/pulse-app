/**
 * Entry point for .github/workflows/oncall.yml. Reads the event GitHub handed the workflow and runs the agent.
 * Run by Node directly (no build step): keep every file in this package to syntax Node can strip types from.
 */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { handle, type AgentEvent, type Deps } from "./agent.ts";
import { Cloudflare } from "./cloudflare.ts";
import { loadConfig } from "./config.ts";
import { GitHub, type Run } from "./github.ts";

interface Payload {
  workflow_run?: Run;
  issue?: { number: number; labels: Array<{ name: string }>; pull_request?: unknown };
  comment?: { body: string; user: { login: string } };
  inputs?: { event?: string; comment_id?: string; option?: string };
}

export function toEvent(name: string, payload: Payload, actor: string): AgentEvent | null {
  if (name === "workflow_run" && payload.workflow_run) return { type: "workflow_run", run: payload.workflow_run };
  if (name === "issue_comment" && payload.issue && payload.comment && !payload.issue.pull_request) {
    return { type: "comment", issueNumber: payload.issue.number, labels: payload.issue.labels.map((l) => l.name), commentBody: payload.comment.body, author: payload.comment.user.login };
  }
  if (name === "workflow_dispatch") {
    const i = payload.inputs ?? {};
    if (i.event === "drill") return { type: "drill" };
    const commentId = Number(i.comment_id);
    const option = Number(i.option);
    if (i.event === "approve" && Number.isInteger(commentId) && commentId > 0 && Number.isInteger(option) && option > 0) return { type: "approve", commentId, option, actor };
  }
  return null;
}

async function main(): Promise<void> {
  const env = process.env;
  const cfg = loadConfig(env);
  const payload = JSON.parse(await readFile(env.GITHUB_EVENT_PATH ?? "", "utf8")) as Payload;
  const event = toEvent(env.GITHUB_EVENT_NAME ?? "", payload, env.GITHUB_TRIGGERING_ACTOR || env.GITHUB_ACTOR || "");
  if (!event) return console.log("Nothing for the on-call agent in this event.");
  const root = resolve(env.GITHUB_WORKSPACE ?? process.cwd());
  const deps: Deps = {
    cfg,
    gh: new GitHub(env.GITHUB_TOKEN ?? "", cfg.repo),
    cf: cfg.cloudflare.token && cfg.cloudflare.accountId ? new Cloudflare(cfg.cloudflare.token, cfg.cloudflare.accountId) : null,
    fetch,
    now: () => new Date(),
    readFile: (path) => readFile(resolve(root, path), "utf8"),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    // Loaded only when the model is on, so a run with it off needs no installed packages at all.
    assess: async (input) => (await import("./ai.ts")).aiAssess(cfg.ai, input),
    log: (line) => console.log(line),
  };
  await handle(deps, event);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}

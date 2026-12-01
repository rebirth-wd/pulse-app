/** Test stand-ins: an in-memory GitHub and Cloudflare, and a `fetch` that answers from a table. No network. */
import type { AiInput, AiResult } from "./ai.ts";
import type { Deps } from "./agent.ts";
import { BOT, loadConfig } from "./config.ts";
import type { Cloudflare } from "./cloudflare.ts";
import type { Comment, GitHub, Issue, Run } from "./github.ts";
import type { WorkerDeployment } from "./types.ts";

export const OWNER = "rebirth-wd";

export class FakeGitHub {
  repo = `${OWNER}/pulse-app`;
  issues: Issue[] = [];
  commentsBy = new Map<number, Comment[]>();
  runList: Run[] = [];
  steps: string[] = [];
  calls: string[] = [];
  private nextId = 1000;

  seedIssue(title: string, body = "", login = BOT, labels: string[] = []): Issue {
    const issue: Issue = { number: this.issues.length + 1, title, state: "open", html_url: `https://github.test/issues/${this.issues.length + 1}`, body, created_at: "2026-12-01T00:00:00Z", user: { login }, labels: labels.map((name) => ({ name })) };
    this.issues.push(issue);
    this.commentsBy.set(issue.number, []);
    return issue;
  }
  addComment(n: number, body: string, login: string, type = "User"): Comment {
    const c: Comment = { id: this.nextId++, body, html_url: `https://github.test/c/${this.nextId}`, created_at: "2026-12-01T00:00:00Z", user: { login, type } };
    this.commentsBy.get(n)!.push(c);
    return c;
  }
  private get(n: number) {
    return this.issues.find((i) => i.number === n)!;
  }
  bodies = (n: number) => this.commentsBy.get(n)!.map((c) => c.body ?? "");
  labelsOf = (n: number) => this.get(n).labels.map((l) => (typeof l === "string" ? l : l.name));

  async openIssuesTitled(title: string) {
    return this.issues.filter((i) => i.state === "open" && i.title === title).reverse();
  }
  async issue(n: number) {
    return this.get(n);
  }
  async createIssue(title: string, body: string, labels: string[]) {
    this.calls.push(`createIssue ${title}`);
    return this.seedIssue(title, body, BOT, labels);
  }
  async closeIssue(n: number) {
    this.get(n).state = "closed";
    return this.get(n);
  }
  async addLabels(n: number, labels: string[]) {
    const i = this.get(n);
    for (const name of labels) if (!this.labelsOf(n).includes(name)) i.labels.push({ name });
  }
  async removeLabel(n: number, label: string) {
    const i = this.get(n);
    i.labels = i.labels.filter((l) => (typeof l === "string" ? l : l.name) !== label);
  }
  async issuesLabelled(label: string) {
    return this.issues.filter((i) => this.labelsOf(i.number).includes(label));
  }
  async comments(n: number) {
    return this.commentsBy.get(n)!;
  }
  async comment(n: number, body: string) {
    return this.addComment(n, body, BOT, "Bot");
  }
  async commentById(id: number) {
    for (const [issueNumber, list] of this.commentsBy) {
      const comment = list.find((c) => c.id === id);
      if (comment) return { comment, issueNumber };
    }
    throw new Error("GitHub GET comment answered 404");
  }
  async editComment(id: number, body: string) {
    const { comment } = await this.commentById(id);
    comment.body = body;
    return comment;
  }
  async run(id: number) {
    const r = this.runList.find((x) => x.id === id);
    if (!r) throw new Error("GitHub GET run answered 404");
    return r;
  }
  async runs(workflow: string) {
    return this.runList.filter((r) => r.path.endsWith(`/${workflow}`));
  }
  async failedSteps() {
    return this.steps;
  }
  async rerunFailedJobs(id: number) {
    this.calls.push(`rerun ${id}`);
  }
  async dispatch(workflow: string, ref: string) {
    this.calls.push(`dispatch ${workflow} ${ref}`);
  }
}

export class FakeCloudflare {
  list: WorkerDeployment[] = [];
  rollbacks: Array<{ worker: string; versionId: string; message: string }> = [];
  fail: string | null = null;
  async deployments() {
    if (this.fail) throw new Error(this.fail);
    return this.list;
  }
  async rollback(worker: string, versionId: string, message: string) {
    this.rollbacks.push({ worker, versionId, message });
    return { id: "dddddddd-new" };
  }
}

export function run(file: string, over: Partial<Run> = {}): Run {
  return { id: 7, name: file, path: `.github/workflows/${file}`, event: "push", head_branch: "main", head_sha: "abc1234def", conclusion: "failure", status: "completed", run_attempt: 1, run_started_at: "2026-12-01T00:00:00Z", html_url: "https://github.test/runs/7", display_title: "a change", ...over };
}

export const API_URL = "https://api.pulse.test";
export const FILES: Record<string, string> = {
  "apps/api/wrangler.jsonc": `{ // comment\n "name": "pulse-app-api",\n "vars": { "PUBLIC_API_URL": "${API_URL}" } }`,
  "apps/dashboard/wrangler.jsonc": `{ "name": "pulse-app-dashboard" }`,
  "docs/RUNBOOKS.md": "# Runbooks\n1. Something is down\n2. Roll back a bad release",
};

export interface Harness {
  deps: Deps;
  gh: FakeGitHub;
  cf: FakeCloudflare;
  /** Addresses that answer 200; anything else answers 503. */
  up: Set<string>;
  emails: Array<{ to: string[]; subject: string; text: string; html: string; from: string }>;
  aiCalls: AiInput[];
  logs: string[];
  clock: { now: Date };
}

export function harness(env: Record<string, string> = {}, ai?: (input: AiInput) => AiResult): Harness {
  const gh = new FakeGitHub();
  const cf = new FakeCloudflare();
  const up = new Set<string>();
  const emails: Harness["emails"] = [];
  const aiCalls: AiInput[] = [];
  const logs: string[] = [];
  const clock = { now: new Date("2026-12-01T02:00:00Z") };
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === "https://api.resend.com/emails") {
      emails.push(JSON.parse(String(init?.body)));
      return Response.json({ id: "email_1" });
    }
    if (url.endsWith("/api/v2/status.json")) return Response.json({ status: { indicator: env.TEST_CLOUDFLARE_STATUS && url.includes("cloudflare") ? env.TEST_CLOUDFLARE_STATUS : "none", description: "x" } });
    return new Response("", { status: up.has(url) ? 200 : 503 });
  }) as typeof fetch;
  const deps: Deps = {
    cfg: loadConfig({ GITHUB_REPOSITORY: gh.repo, ...env }),
    gh: gh as unknown as GitHub,
    cf: cf as unknown as Cloudflare,
    fetch: fetchImpl,
    now: () => clock.now,
    readFile: async (path) => {
      if (FILES[path] === undefined) throw new Error(`no file ${path}`);
      return FILES[path];
    },
    sleep: async () => {},
    assess: async (input) => {
      aiCalls.push(input);
      return ai ? ai(input) : { assessment: null, called: false };
    },
    log: (l) => logs.push(l),
  };
  return { deps, gh, cf, up, emails, aiCalls, logs, clock };
}

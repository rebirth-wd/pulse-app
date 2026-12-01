/** The few GitHub REST calls the agent makes, by plain `fetch` with the workflow's own token. */
export type Fetch = typeof fetch;

export interface Issue {
  number: number;
  title: string;
  state: string;
  html_url: string;
  body: string | null;
  created_at: string;
  user: { login: string } | null;
  labels: Array<{ name: string } | string>;
  pull_request?: unknown;
}

export interface Comment {
  id: number;
  body: string | null;
  html_url: string;
  created_at: string;
  user: { login: string; type: string } | null;
  author_association?: string;
}

export interface Run {
  id: number;
  name: string;
  path: string;
  event: string;
  head_branch: string | null;
  head_sha: string;
  conclusion: string | null;
  status: string;
  run_attempt: number;
  run_started_at: string;
  html_url: string;
  display_title: string;
}

export class GitHubError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export class GitHub {
  private token: string;
  private fetchImpl: Fetch;
  repo: string;
  constructor(token: string, repo: string, fetchImpl: Fetch = fetch) {
    this.token = token;
    this.repo = repo;
    this.fetchImpl = fetchImpl;
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`https://api.github.com/repos/${this.repo}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "pulse-oncall",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw new GitHubError(res.status, `GitHub ${method} ${path} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return (res.status === 204 ? undefined : await res.json()) as T;
  }

  /** Open issues with exactly this title, newest first. Pull requests are left out. */
  async openIssuesTitled(title: string): Promise<Issue[]> {
    const all = await this.call<Issue[]>("GET", "/issues?state=open&per_page=100&sort=created&direction=desc");
    return all.filter((i) => !i.pull_request && i.title === title);
  }
  issue = (n: number) => this.call<Issue>("GET", `/issues/${n}`);
  createIssue = (title: string, body: string, labels: string[]) => this.call<Issue>("POST", "/issues", { title, body, labels });
  closeIssue = (n: number) => this.call<Issue>("PATCH", `/issues/${n}`, { state: "closed", state_reason: "completed" });
  addLabels = (n: number, labels: string[]) => this.call<unknown>("POST", `/issues/${n}/labels`, { labels });
  async removeLabel(n: number, label: string): Promise<void> {
    await this.call<unknown>("DELETE", `/issues/${n}/labels/${encodeURIComponent(label)}`).catch((e) => {
      if (!(e instanceof GitHubError) || e.status !== 404) throw e;
    });
  }
  /** Issues carrying a label, any state, updated since a moment (used to count this month's model calls). */
  issuesLabelled = (label: string, since: string) =>
    this.call<Issue[]>("GET", `/issues?state=all&per_page=100&labels=${encodeURIComponent(label)}&since=${encodeURIComponent(since)}`);

  async comments(n: number): Promise<Comment[]> {
    const out: Comment[] = [];
    for (let page = 1; page <= 5; page++) {
      const batch = await this.call<Comment[]>("GET", `/issues/${n}/comments?per_page=100&page=${page}`);
      out.push(...batch);
      if (batch.length < 100) break;
    }
    return out;
  }
  comment = (n: number, body: string) => this.call<Comment>("POST", `/issues/${n}/comments`, { body });
  /** One comment by id, with the number of the issue it is on. */
  async commentById(id: number): Promise<{ comment: Comment; issueNumber: number }> {
    const comment = await this.call<Comment & { issue_url: string }>("GET", `/issues/comments/${id}`);
    return { comment, issueNumber: Number(comment.issue_url.split("/").pop()) };
  }
  editComment = (id: number, body: string) => this.call<Comment>("PATCH", `/issues/comments/${id}`, { body });

  run = (id: number) => this.call<Run>("GET", `/actions/runs/${id}`);
  async runs(workflow: string, branch: string): Promise<Run[]> {
    const r = await this.call<{ workflow_runs: Run[] }>("GET", `/actions/workflows/${workflow}/runs?branch=${encodeURIComponent(branch)}&status=completed&per_page=10`);
    return r.workflow_runs;
  }
  /** Names of the failed jobs and their failed steps, e.g. "deploy > Smoke test". */
  async failedSteps(runId: number): Promise<string[]> {
    const r = await this.call<{ jobs: Array<{ name: string; conclusion: string | null; steps?: Array<{ name: string; conclusion: string | null }> }> }>("GET", `/actions/runs/${runId}/jobs?per_page=50`);
    return r.jobs
      .filter((j) => j.conclusion === "failure")
      .flatMap((j) => {
        const steps = (j.steps ?? []).filter((s) => s.conclusion === "failure").map((s) => `${j.name} > ${s.name}`);
        return steps.length ? steps : [j.name];
      });
  }
  rerunFailedJobs = (runId: number) => this.call<void>("POST", `/actions/runs/${runId}/rerun-failed-jobs`, {});
  dispatch = (workflow: string, ref: string) => this.call<void>("POST", `/actions/workflows/${workflow}/dispatches`, { ref });
}

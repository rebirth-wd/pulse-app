/** What woke the agent. Each kind maps to one runbook section and one fixed set of possible actions (rules.ts). */
export type SignalKind = "site_down" | "deploy_failed" | "backup_failed" | "security_failed" | "ci_failed" | "drill";

export interface Signal {
  kind: SignalKind;
  /** Title of the incident issue. For `site_down` it is the uptime check's own issue. */
  title: string;
  /** One plain sentence: what happened. */
  headline: string;
  /** The workflow run that failed, when a run is the signal. */
  run?: { id: number; attempt: number; url: string; name: string; path: string };
}

/**
 * The allowlist. Nothing outside this union can be proposed, stored or run, and each is undone by running a
 * deploy. Anything that touches data (database, secrets, a business's settings) is deliberately absent.
 */
export type Action =
  | { type: "rollback_worker"; service: string; worker: string; toVersionId: string; expectDeploymentId: string; urls: string[] }
  | { type: "rerun_failed_jobs"; runId: number }
  | { type: "run_deploy"; workflow: string }
  | { type: "drill_noop" };

export interface Option {
  n: number;
  label: string;
  detail: string;
  recommended: boolean;
  action: Action;
}

export interface Proposal {
  v: 1;
  id: string;
  kind: SignalKind;
  createdAt: string;
  expiresAt: string;
  status: "pending" | "approved" | "dismissed";
  /** SHA-256 of the key in the emailed approve link. The key itself is never written to the (public) issue. */
  keyHash: string;
  options: Option[];
}

export interface Probe {
  name: string;
  url: string;
  up: boolean;
  status: number | null;
}

export interface DeployRun {
  id: number;
  conclusion: string | null;
  startedAt: string;
  sha: string;
  title: string;
  url: string;
}

export interface WorkerDeployment {
  id: string;
  createdOn: string;
  versionId: string | null;
  message: string | null;
}

export interface ServiceFacts {
  service: string;
  label: string;
  worker: string;
  deployWorkflow: string;
  latestRun: DeployRun | null;
  lastGoodRun: DeployRun | null;
  /** Newest first. Null when Cloudflare could not be read (no token, or the call failed). */
  deployments: WorkerDeployment[] | null;
  deploymentsError?: string;
}

export interface Facts {
  probes: Probe[];
  /** Down targets that no service in this repo owns (the demo site, the landing page). */
  elsewhere: string[];
  services: ServiceFacts[];
  providers: Array<{ name: string; status: string }>;
  failedSteps: string[];
}

export interface Assessment {
  source: "rules" | "ai";
  summary: string;
  likelyCause: string;
  nextSteps: string[];
  /** Why the model was not used, when it was meant to be. */
  aiNote?: string;
  usage?: { model: string; inputTokens: number; outputTokens: number; costUsd: number };
}

import type { SignalKind } from "./types.ts";

/**
 * The deployable things in this repo the agent may act on. Worker names and addresses are never typed here:
 * the name is read from the service's wrangler config when the agent runs, and addresses come from the uptime
 * check's issue, so renaming a Worker needs no change in this package.
 */
export interface Service {
  id: string;
  label: string;
  /** Names the uptime check (scripts/uptime.sh) uses for this service's addresses. */
  uptimeNames: string[];
  wranglerConfig: string;
  /** File name under .github/workflows/. */
  deployWorkflow: string;
}

export const SERVICES: Service[] = [
  { id: "api", label: "API", uptimeNames: ["API", "Widget script"], wranglerConfig: "apps/api/wrangler.jsonc", deployWorkflow: "deploy-api.yml" },
  { id: "dashboard", label: "Dashboard", uptimeNames: ["Dashboard"], wranglerConfig: "apps/dashboard/wrangler.jsonc", deployWorkflow: "deploy-dashboard.yml" },
];

/** Workflow file -> the signal its failure on main raises, and the incident issue's title. */
export const WATCHED: Record<string, { kind: SignalKind; title: string }> = {
  "uptime.yml": { kind: "site_down", title: "Site down: the uptime check failed" },
  "deploy-api.yml": { kind: "deploy_failed", title: "Release failed: API" },
  "deploy-dashboard.yml": { kind: "deploy_failed", title: "Release failed: dashboard" },
  "backup.yml": { kind: "backup_failed", title: "Database backup failed" },
  "security.yml": { kind: "security_failed", title: "Security check failed on main" },
  "ci.yml": { kind: "ci_failed", title: "Checks failed on main" },
};

export const RUNBOOK: Record<SignalKind, string> = {
  site_down: 'docs/RUNBOOKS.md, "1. Something is down" and "2. Roll back a bad release"',
  deploy_failed: 'docs/RUNBOOKS.md, "2. Roll back a bad release"',
  backup_failed: "docs/BACKUPS.md",
  security_failed: 'docs/RUNBOOKS.md, "6. A security report arrives"',
  ci_failed: "README.md (checks) and the failed run",
  drill: "docs/ONCALL.md",
};

export const STATUS_PAGES = [
  { name: "Cloudflare", url: "https://www.cloudflarestatus.com/api/v2/status.json" },
  { name: "Neon", url: "https://neonstatus.com/api/v2/status.json" },
  { name: "Clerk", url: "https://status.clerk.com/api/v2/status.json" },
  { name: "Resend", url: "https://resend-status.com/api/v2/status.json" },
];

export const BOT = "github-actions[bot]";
export const LABEL = "oncall";
export const LABEL_WAITING = "oncall:awaiting-approval";
export const LABEL_AI = "oncall:ai";

/** A rollback is offered only when the last release is this recent, and recommended only inside the shorter window. */
export const ROLLBACK_OFFER_HOURS = 24;
export const ROLLBACK_RECOMMEND_HOURS = 3;

/**
 * Claude Haiku 5.5 list prices in USD per million tokens for prompts up to 100K tokens (checked 2026-11-03).
 * Used for the cost line in each alert and for the worst-case figure the monthly cap is built on.
 */
export const AI_PRICE = { inputPerM: 0.1, outputPerM: 0.5 };
export const AI_MAX_OUTPUT_TOKENS = 2000;
/** The model is not called with a prompt longer than this many characters (about 20K tokens). */
export const AI_MAX_PROMPT_CHARS = 60_000;

export interface Config {
  mode: "on" | "alert" | "off";
  repo: string;
  notify: string;
  approvers: string[];
  approvalHours: number;
  ai: { on: boolean; apiKey: string; model: string; maxPerMonth: number };
  email: { to: string; from: string; apiKey: string };
  cloudflare: { token: string; accountId: string };
}

type Env = Record<string, string | undefined>;
const num = (v: string | undefined, fallback: number) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : fallback);

export function loadConfig(env: Env): Config {
  const repo = env.GITHUB_REPOSITORY ?? "";
  const owner = repo.split("/")[0] ?? "";
  const mode = env.ONCALL_MODE === "off" || env.ONCALL_MODE === "alert" ? env.ONCALL_MODE : "on";
  const notify = (env.ONCALL_NOTIFY || owner).replace(/^@/, "");
  return {
    mode,
    repo,
    notify,
    approvers: (env.ONCALL_APPROVERS || notify).split(",").map((s) => s.trim().replace(/^@/, "").toLowerCase()).filter(Boolean),
    approvalHours: num(env.ONCALL_APPROVAL_HOURS, 12),
    ai: {
      on: env.ONCALL_AI === "on" && !!env.ANTHROPIC_API_KEY,
      apiKey: env.ANTHROPIC_API_KEY ?? "",
      model: env.ONCALL_AI_MODEL || "claude-haiku-5-5",
      maxPerMonth: num(env.ONCALL_AI_MAX_PER_MONTH, 100),
    },
    email: { to: env.ONCALL_EMAIL_TO ?? "", from: env.ONCALL_EMAIL_FROM || "Rebirth Pulse <onboarding@resend.dev>", apiKey: env.RESEND_API_KEY ?? "" },
    cloudflare: { token: env.CLOUDFLARE_API_TOKEN ?? "", accountId: env.CLOUDFLARE_ACCOUNT_ID ?? "" },
  };
}

/** The most one assessment can cost, in USD: a full prompt and a full reply at list price. */
export const worstCaseCallUsd = () => ((AI_MAX_PROMPT_CHARS / 3) * AI_PRICE.inputPerM + AI_MAX_OUTPUT_TOKENS * AI_PRICE.outputPerM) / 1_000_000;

/** First match of a top-level string setting in a wrangler.jsonc file. Good enough for `name` and one var. */
export function readSetting(jsonc: string, key: string): string | null {
  return new RegExp(`"${key}"\\s*:\\s*"([^"]+)"`).exec(jsonc)?.[1] ?? null;
}

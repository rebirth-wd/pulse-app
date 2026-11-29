import type { Hono } from "hono";
import type { PgClient } from "@rebirth-wd/db";
import type { Job } from "./lib/jobs";
import type { DashboardAuth } from "./lib/auth";

/** Worker bindings and vars. Secrets are set with `wrangler secret put` (see .dev.vars.example). */
export interface Bindings {
  HYPERDRIVE: Hyperdrive;
  EMAIL_QUEUE: Queue<Job>;
  /** Static assets: the widget CDN build under /widget/. */
  ASSETS?: Fetcher;
  /** "off" logs only; "sandbox" sends business-facing mail only (Resend sandbox); "live" sends everything. */
  EMAIL_MODE?: "off" | "sandbox" | "live";
  EMAIL_FROM?: string;
  RESEND_API_KEY?: string;
  /** HMAC key for unsubscribe links. Must stay stable: old links must keep working (Spam Act). */
  UNSUBSCRIBE_SECRET?: string;
  TURNSTILE_SECRET_KEY?: string;
  /** Public origin of this API, used in links inside emails. */
  PUBLIC_API_URL?: string;
  /** Clerk instance publishable key (public). The token issuer and JWKS URL are derived from it. */
  CLERK_PUBLISHABLE_KEY?: string;
  /** Optional Clerk JWT public key (PEM) for networkless verification. Public, not a secret. */
  CLERK_JWT_KEY?: string;
  /** Comma-separated dashboard origins: CORS allowlist and the accepted token `azp` values. */
  DASHBOARD_ORIGINS?: string;
}

/** Per-request services, swappable in tests. */
export interface Deps {
  /** Opens a pg client for this request (D3). The app ends it when the request is done. */
  connect(env: Bindings): Promise<PgClient>;
}

export type Variables = {
  deps: Deps;
  /** Lazily opened per-request DB client. */
  db(): Promise<PgClient>;
  /** Set by dashboardAuth on /v1/dashboard/* routes. */
  auth: DashboardAuth;
};
export type AppEnv = { Bindings: Bindings; Variables: Variables };
export type App = Hono<AppEnv>;

export interface CronJob {
  name: string;
  /** Runs on every 15-minute cron tick. Keep under the 10 ms CPU budget: enqueue, don't process. */
  run(env: Bindings, ctx: ExecutionContext, deps: Deps): Promise<void>;
}

/** Handles queue messages whose `type` matches. Throwing retries the message. */
export type QueueHandler = (job: Job, env: Bindings, deps: Deps) => Promise<void>;

/** A feature module: a folder under src/modules/<name>/ plus one line in registry.ts. */
export interface PulseModule {
  name: string;
  /** Mounted under /v1. Routes under /dashboard/* are authenticated (Clerk) and get `c.var.auth`. */
  routes?: (app: App) => void;
  jobs?: CronJob[];
  /** Queue handlers keyed by job type (D10: email jobs only). */
  queues?: Partial<Record<Job["type"], QueueHandler>>;
}

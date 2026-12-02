import type { Hono } from "hono";
import type { PgClient } from "@rebirth-wd/db";
import type { Entitlements, FeatureKey, ModuleKey } from "@rebirth-wd/shared";
import type { Job, JobType } from "./lib/jobs";
import type { DashboardAuth } from "./lib/auth";
import type { OrgRole } from "@rebirth-wd/shared";

/** Worker bindings and vars. Secrets are set with `wrangler secret put` (see .dev.vars.example). */
export interface Bindings {
  HYPERDRIVE: Hyperdrive;
  EMAIL_QUEUE: Queue<Job>;
  /** Static assets: the widget CDN build under /widget/. */
  ASSETS?: Fetcher;
  /** "off" logs only; "sandbox" sends business-facing mail only (Resend sandbox); "live" sends everything. */
  EMAIL_MODE?: "off" | "sandbox" | "live";
  EMAIL_FROM?: string;
  /** Pulse's own support address (D60): a new problem report is emailed here. Unset = reports are not emailed. */
  SUPPORT_EMAIL?: string;
  RESEND_API_KEY?: string;
  /** HMAC key for unsubscribe links. Must stay stable: old links must keep working (Spam Act). */
  UNSUBSCRIBE_SECRET?: string;
  TURNSTILE_SECRET_KEY?: string;
  /** Secret: the Sentry project's DSN (D49). Unset = no error reports leave the Worker. */
  SENTRY_DSN?: string;
  /** Flood protection on POST /v1/enquiries (D46): per website + visitor address, and per website in total. */
  ENQUIRY_VISITOR_LIMITER?: RateLimit;
  ENQUIRY_SITE_LIMITER?: RateLimit;
  /** Site config refresh (D67): per website. */
  SITE_CONFIG_LIMITER?: RateLimit;
  /** "off" switches the limiters off (E2E, which sends many enquiries from one address). Unset in production. */
  RATE_LIMIT?: "off";
  /** Public origin of this API, used in links inside emails. */
  PUBLIC_API_URL?: string;
  /** Clerk instance publishable key (public). The token issuer and JWKS URL are derived from it. */
  CLERK_PUBLISHABLE_KEY?: string;
  /** Optional Clerk JWT public key (PEM) for networkless verification. Public, not a secret. */
  CLERK_JWT_KEY?: string;
  /** Comma-separated dashboard origins: CORS allowlist and the accepted token `azp` values. */
  DASHBOARD_ORIGINS?: string;
  /** Comma-separated Clerk user ids with operator (super-admin) access to /v1/operator/* (D28). Public ids, not secrets. */
  OPERATOR_USER_IDS?: string;
  /** Stripe billing (D34). "off": no Checkout, portal or webhook. "test"/"live" must match the Stripe key's mode. */
  BILLING_MODE?: "off" | "test" | "live";
  /**
   * "on": a business may start its own account ("Start free") and sees the Plan page (D32-D35). Anything else,
   * or unset: done-for-you (D72). Accounts are made in the operator console and nothing about plans or payment is shown.
   */
  SELF_SERVE?: "on" | "off";
  /** Monthly prices in whole AUD per paid plan, e.g. "leads:29,site:59,pro:99". Shown in the dashboard and used by `stripe:sync`. */
  BILLING_PRICES_AUD?: string;
  /** Stripe Tax Rate id (GST 10%, inclusive). Set only when the seller is GST-registered (D40); empty = no GST. */
  BILLING_GST_TAX_RATE_ID?: string;
  /** Secret: Stripe API key (restricted key preferred). sk_test_/rk_test_ in test mode. */
  STRIPE_SECRET_KEY?: string;
  /** Secret: signing secret of the Stripe webhook endpoint (whsec_...). */
  STRIPE_WEBHOOK_SECRET?: string;
  /** Stripe Customer Portal configuration id (bpc_...) made by `stripe:sync`. Empty: Stripe's default configuration. */
  BILLING_PORTAL_CONFIGURATION?: string;
  // ----- Phase 1 prototype -----
  /** Secret: 32 random bytes, base64. Encrypts per-client secrets (their Resend API key) before they are stored. */
  SETTINGS_ENCRYPTION_KEY?: string;
  /** Local runs and E2E only: a mock Resend. Unset in production (https://api.resend.com). */
  RESEND_BASE_URL?: string;
  /** Secret: OpenRouter API key for AI reply drafts. Without it drafts use the built-in template. */
  OPENROUTER_API_KEY?: string;
  /** Local runs and E2E only: a mock OpenRouter. */
  OPENROUTER_BASE_URL?: string;
  /** OpenRouter model id used when a client has none set. Defaults to a free model. */
  AI_MODEL_DEFAULT?: string;
  /** AI-written drafts per business per day; above it drafts use the template. Default 50. */
  AI_DRAFTS_PER_DAY?: string;
  /** SMS provider id (see modules/sms/providers.ts). Unset = SMS is "not configured" and cannot be switched on. */
  SMS_PROVIDER?: string;
  /** Sender id or number SMS is sent from. */
  SMS_FROM?: string;
  /** Secrets: the SMS provider's credentials (account id / username, and key / token). */
  SMS_ACCOUNT?: string;
  SMS_API_KEY?: string;
  /** Local runs and E2E only: a mock SMS provider. */
  SMS_BASE_URL?: string;
  /** Secret: shared token the SMS provider sends with inbound-message webhooks (STOP replies). */
  SMS_WEBHOOK_SECRET?: string;
  /** Website analytics (D37). Secret: Cloudflare API token with Account > Account Analytics > Read. */
  CF_ANALYTICS_API_TOKEN?: string;
  /** The Cloudflare account whose Web Analytics sites can be connected. Public id, not a secret. */
  CF_ANALYTICS_ACCOUNT_ID?: string;
  /** Secret: a Google service-account key (the whole JSON file) with the Analytics Data API enabled. */
  GA4_SERVICE_ACCOUNT_JSON?: string;
  /** Site content (D38): R2 bucket for uploaded images. Not bound = uploads off, images are added by address. */
  CONTENT_BUCKET?: R2Bucket;
  /** AI drafts (D39). Unset or "off": no drafts. A provider is on only when everything it needs is also set. */
  AI_PROVIDER?: "off" | "workers-ai" | "openai-compatible";
  /** The model id to ask, as the provider names it. Required: Pulse has no default model. */
  AI_MODEL?: string;
  /** `workers-ai`: the Workers AI binding. */
  AI?: Ai;
  /** `openai-compatible`: the service's base address ending in /v1 (or its equivalent), and its secret key. */
  AI_BASE_URL?: string;
  AI_API_KEY?: string;
  /** "on" when the `openai-compatible` model reads images, which switches photo descriptions on. */
  AI_VISION?: "on" | "off";
  /** Optional spend brake: the most drafts any one business may make per day, below its plan's allowance. */
  AI_MAX_PER_DAY?: string;
  // ----- On-call approve link (D60) -----
  /** `owner/name` of the repository whose on-call workflow the approve link starts. */
  ONCALL_REPO?: string;
  /** Secret: a fine-grained GitHub token for that repository only (Actions: read and write). Unset = the link page explains how to approve on GitHub. */
  ONCALL_GITHUB_TOKEN?: string;
  /** Bounds guessing at approve links: per visitor address. */
  ONCALL_LIMITER?: RateLimit;
  // ----- Publish now (D70) -----
  /** Which GitHub workflow rebuilds which website: `siteKey=owner/repo:workflow.yml[@ref]`, comma-separated. */
  PUBLISH_TARGETS?: string;
  /** Secret: a fine-grained GitHub token for the site repositories only (Actions: read and write). Unset = "Publish now" is off. */
  PUBLISH_GITHUB_TOKEN?: string;
  /** Local runs and E2E only: a mock GitHub. Unset in production (https://api.github.com). */
  PUBLISH_GITHUB_URL?: string;
  /** "Publish now" and a deploy's uncached read: per website. */
  PUBLISH_LIMITER?: RateLimit;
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
  /** Set on /v1/onboarding/* routes: a verified session with an active org that may not be linked yet. */
  session: { userId: string; orgId: string; role: OrgRole };
  /** Set on /v1/operator/* routes: a verified operator (D28). */
  operator: { userId: string };
  /** On /v1/dashboard/* routes: the tenant's plan and modules (D33). Loaded on first use, once per request. */
  entitlements(): Promise<TenantAccess>;
};
/**
 * Entitlements plus whether a Stripe customer exists (never sent to the browser as an id) and the per-client
 * features the operator switched on (off by default, never part of a plan).
 */
export type TenantAccess = Entitlements & { hasCustomer: boolean; features: FeatureKey[] };
/** A subscriber to an event job. Receives the narrowed job. */
export type EventHandler<T extends JobType> = (job: Extract<Job, { type: T }>, env: Bindings, deps: Deps) => Promise<void>;
export type AppEnv = { Bindings: Bindings; Variables: Variables };
export type App = Hono<AppEnv>;

export interface CronJob {
  name: string;
  /** Runs on every 15-minute cron tick. Keep under the 10 ms CPU budget: enqueue, don't process. */
  /** `now` is the tick's scheduled time: use it (not `new Date()`) to decide whether this tick is yours. */
  run(env: Bindings, ctx: ExecutionContext, deps: Deps, now: Date): Promise<void>;
}

/** Handles queue messages whose `type` matches. Throwing retries the message. */
export type QueueHandler = (job: Job, env: Bindings, deps: Deps) => Promise<void>;

/** A feature module: a folder under src/modules/<name>/ plus one line in registry.ts. */
export interface PulseModule {
  name: string;
  /**
   * The plan module this feature belongs to (D33). Its /dashboard/* routes then answer 402 `module_locked` for
   * tenants whose plan does not include it. The module itself holds no plan logic.
   */
  requires?: ModuleKey;
  /**
   * Mounted under /v1. Clerk-authenticated groups: /dashboard/* (`c.var.auth`), /onboarding/* (`c.var.session`),
   * /operator/* (`c.var.operator`).
   */
  routes?: (app: App) => void;
  jobs?: CronJob[];
  /** Queue handlers keyed by job type (D10: email jobs only). */
  queues?: Partial<Record<Job["type"], QueueHandler>>;
  /**
   * Event subscribers. Unlike `queues` (one owner per job type), any number of modules may listen to an event,
   * so a new feature reacts to a new enquiry without touching the enquiries module. Handlers run one after
   * another; if one throws, the message is retried and all run again, so each must be idempotent.
   */
  on?: { "enquiry.created"?: EventHandler<"enquiry.created"> };
}

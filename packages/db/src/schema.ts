/**
 * Drizzle schema (D3). Tables only: roles, RLS (ENABLE + FORCE), policies and SECURITY DEFINER lookups
 * live in the hand-written migration `migrations/0001_rls.sql` (D2), because drizzle-kit cannot emit FORCE.
 *
 * Every tenant-owned table has `tenant_id`, a `(tenant_id, id)` unique key and composite foreign keys,
 * so a row can never point at another tenant's row.
 */
import { sql } from "drizzle-orm";
import { boolean, check, date, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const tenants = pgTable("tenants", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  /** Where new-lead alerts go. */
  notifyEmail: text("notify_email").notNull(),
  /** Reply-to on lead-facing email (D11). Falls back to notify_email. */
  replyToEmail: text("reply_to_email"),
  /** Clerk Organization id (D7). Set in Phase 6 when the tenant signs in. */
  clerkOrgId: text("clerk_org_id").unique(),
  /** Set by the operator (e.g. unpaid subscription, D30): the business can no longer open the dashboard. */
  suspendedAt: timestamp("suspended_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const sites = pgTable(
  "sites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Exact origins (scheme://host[:port]) allowed to post enquiries and read config. */
    allowedOrigins: text("allowed_origins").array().notNull().default(sql`'{}'::text[]`),
    privacyUrl: text("privacy_url").notNull(),
    consentText: text("consent_text").notNull(),
    /** Per-site enquiry form: projects with price bands, budgets, timings. Shape: SiteFormConfig in @rebirth-wd/shared. */
    formConfig: jsonb("form_config").notNull(),
    /** Optional Turnstile widget site key. When set, the API requires a valid token. */
    turnstileSiteKey: text("turnstile_site_key"),
    createdAt: createdAt(),
  },
  (t) => [unique("sites_tenant_id_id_key").on(t.tenantId, t.id)],
);

/**
 * Public directory of site keys (the key is printed in every page that embeds the widget, so it is not a secret).
 * No RLS: it maps a key to ids only, and is the one way to find a tenant from an unauthenticated request.
 */
export const siteKeys = pgTable(
  "site_keys",
  {
    key: text("key").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    siteId: uuid("site_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId, t.siteId], foreignColumns: [sites.tenantId, sites.id], name: "site_keys_site_fk" }).onDelete("cascade"),
    check("site_keys_key_format", sql`${t.key} ~ '^pk_[a-z0-9_]{8,64}$'`),
  ],
);

/** `sales`: a sales pitch, not a lead (D63). It is never alerted, chased or counted. */
export const ENQUIRY_STATUSES = ["new", "contacted", "quoted", "won", "lost", "sales"] as const;

export const enquiries = pgTable(
  "enquiries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    siteId: uuid("site_id").notNull(),
    status: text("status", { enum: ENQUIRY_STATUSES }).notNull().default("new"),
    project: text("project").notNull(),
    projectLabel: text("project_label").notNull(),
    budget: text("budget"),
    timing: text("timing"),
    suburb: text("suburb"),
    name: text("name").notNull(),
    email: text("email").notNull(),
    phone: text("phone"),
    message: text("message"),
    /** The consent wording the visitor saw and ticked, kept as evidence (Privacy Act). */
    consentText: text("consent_text").notNull(),
    consentedAt: timestamp("consented_at", { withTimezone: true }).notNull(),
    estimateMin: integer("estimate_min"),
    estimateMax: integer("estimate_max"),
    /** Job value in whole dollars, set by the business in the dashboard (quote or won amount). */
    value: integer("value"),
    /** First-party journey collected in the browser and sent once with the enquiry (D9). */
    journey: jsonb("journey"),
    /** The business's own questions and the visitor's answers, worded as sent (D69): `[{ question, answer }]`. */
    details: jsonb("details").$type<Array<{ question: string; answer: string }>>(),
    createdAt: createdAt(),
    contactedAt: timestamp("contacted_at", { withTimezone: true }),
    /** Set by the follow-up cron when a lead is still `new` after 24 h. */
    overdueAt: timestamp("overdue_at", { withTimezone: true }),
    businessNotifiedAt: timestamp("business_notified_at", { withTimezone: true }),
    leadConfirmedAt: timestamp("lead_confirmed_at", { withTimezone: true }),
  },
  (t) => [
    unique("enquiries_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({ columns: [t.tenantId, t.siteId], foreignColumns: [sites.tenantId, sites.id], name: "enquiries_site_fk" }).onDelete("cascade"),
    check("enquiries_status_check", sql`${t.status} in ('new','contacted','quoted','won','lost','sales')`),
    index("enquiries_tenant_created_idx").on(t.tenantId, t.createdAt.desc()),
    index("enquiries_new_idx").on(t.createdAt).where(sql`${t.status} = 'new' and ${t.overdueAt} is null`),
    check("enquiries_value_check", sql`${t.value} is null or ${t.value} >= 0`),
  ],
);

/** Dashboard notes on a lead. Append-only for the app role. */
export const enquiryNotes = pgTable(
  "enquiry_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    enquiryId: uuid("enquiry_id").notNull(),
    /** Clerk user id of the author. */
    authorId: text("author_id").notNull(),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId, t.enquiryId], foreignColumns: [enquiries.tenantId, enquiries.id], name: "enquiry_notes_enquiry_fk" }).onDelete("cascade"),
    index("enquiry_notes_enquiry_idx").on(t.tenantId, t.enquiryId, t.createdAt),
    check("enquiry_notes_body_len", sql`char_length(${t.body}) between 1 and 4000`),
  ],
);

/** Spam Act: one-click unsubscribes, per tenant (a lead can unsubscribe from one business, not all). */
export const emailSuppressions = pgTable(
  "email_suppressions",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    /** Lower-cased. */
    email: text("email").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.email] }), check("email_suppressions_lower", sql`${t.email} = lower(${t.email})`)],
);

/**
 * Operator audit log (D29). Not tenant-owned: one row per operator change (link, unlink, onboard).
 * RLS on with no policy and no grants: only the SECURITY DEFINER pulse_op_* functions in 0005 write or read it.
 */
export const operatorAudit = pgTable(
  "operator_audit",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Clerk user id of the operator. */
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    tenantId: uuid("tenant_id"),
    detail: jsonb("detail").notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("operator_audit_created_idx").on(t.createdAt.desc())],
);

/**
 * "Link this business" requests from Clerk orgs that are not linked to a tenant yet (D30). The operator approves
 * (links to a tenant) or declines. Written only by the SECURITY DEFINER functions in 0005.
 */
export const linkRequests = pgTable(
  "link_requests",
  {
    orgId: text("org_id").primaryKey(),
    /** Clerk user id that pressed the button. */
    userId: text("user_id").notNull(),
    /** Org name as the requester's browser reported it. Display only, never trusted. */
    orgName: text("org_name").notNull(),
    status: text("status", { enum: ["pending", "declined"] }).notNull().default("pending"),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("link_requests_status_check", sql`${t.status} in ('pending','declined')`),
    check("link_requests_org_name_len", sql`char_length(${t.orgName}) between 1 and 100`),
  ],
);

export const PLAN_IDS = ["free", "leads", "site", "pro", "managed"] as const;
export const SUBSCRIPTION_SOURCES = ["free", "stripe", "operator"] as const;
export const MODULE_KEYS = ["analytics", "enquiries", "content", "ai"] as const;
/**
 * Per-client feature toggles (Phase 1 prototype). Stored in `entitlement_overrides` next to the plan-module
 * overrides, but never part of a plan: a feature is on only when the operator granted it. Off by default.
 */
export const FEATURE_KEYS = ["instant-response", "consent-banner", "attribution", "sms"] as const;
export const OVERRIDE_KEYS = [...MODULE_KEYS, ...FEATURE_KEYS] as const;

/**
 * One row per tenant: its plan and, for Stripe-billed plans, the Stripe ids and status (D33, D34).
 * Created by a trigger on tenants (plan `managed`: tenants made by the owner or the operator are Rebirth clients);
 * self-serve signup sets `free`. The app role can only read it. Writes go through the SECURITY DEFINER
 * functions in 0007 (`pulse_billing_*`), called after the Worker has verified a Stripe signature or a session.
 */
export const subscriptions = pgTable(
  "subscriptions",
  {
    tenantId: uuid("tenant_id")
      .primaryKey()
      .references(() => tenants.id, { onDelete: "cascade" }),
    plan: text("plan", { enum: PLAN_IDS }).notNull().default("managed"),
    source: text("source", { enum: SUBSCRIPTION_SOURCES }).notNull().default("operator"),
    /** Stripe subscription status, or `active` when there is no Stripe subscription. */
    status: text("status").notNull().default("active"),
    stripeCustomerId: text("stripe_customer_id").unique(),
    stripeSubscriptionId: text("stripe_subscription_id").unique(),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    /** Creation time of the newest Stripe event applied. Older events are ignored (Stripe does not order them). */
    stripeEventAt: timestamp("stripe_event_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("subscriptions_plan_check", sql`${t.plan} in ('free','leads','site','pro','managed')`),
    check("subscriptions_source_check", sql`${t.source} in ('free','stripe','operator')`),
    check(
      "subscriptions_status_check",
      sql`${t.status} in ('active','trialing','past_due','unpaid','canceled','incomplete','incomplete_expired','paused')`,
    ),
  ],
);

/** Operator grants or removes one module for one tenant, on top of the plan (D33). Read-only for the app role. */
export const entitlementOverrides = pgTable(
  "entitlement_overrides",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    module: text("module", { enum: OVERRIDE_KEYS }).notNull(),
    /** true adds the module, false removes it. */
    granted: boolean("granted").notNull(),
    reason: text("reason"),
    /** Clerk user id of the operator. */
    byUserId: text("by_user_id"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.module] }), check("entitlement_overrides_module_check", sql`${t.module} in ('analytics','enquiries','content','ai','instant-response','consent-banner','attribution','sms')`)],
);

/**
 * Stripe webhook events already handled, by event id, so a redelivery is a no-op (D34). Not tenant-owned:
 * RLS on with no policy and no grants; only `pulse_billing_apply()` writes it.
 */
export const billingEvents = pgTable("billing_events", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Which modules each plan includes (D62). One row per plan the operator has saved; a plan with no row uses the
 * defaults in `pulse_plan_default_modules()` (the same map as PLANS in @rebirth-wd/shared). Not tenant-owned:
 * RLS on with no policy and no grants. Read through `pulse_plan_modules()`, written only by the audited
 * `pulse_op_set_plan_features` and `pulse_op_reset_plan_features` (migration 0022).
 */
export const planFeatures = pgTable(
  "plan_features",
  {
    planId: text("plan_id", { enum: PLAN_IDS }).primaryKey(),
    modules: text("modules").array().notNull(),
    /** Clerk user id of the operator who saved it. Null for the seeded rows. */
    updatedBy: text("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("plan_features_plan_check", sql`${t.planId} in ('free','leads','site','pro','managed')`),
    check("plan_features_modules_check", sql`${t.modules} <@ ARRAY['analytics','enquiries','content','ai']`),
  ],
);

// ---------- Phase 1 prototype: per-client settings and feature tables ----------

/**
 * Per-client settings the operator manages. `resend_key_enc` is the client's own Resend API key, AES-GCM
 * encrypted in the Worker (SETTINGS_ENCRYPTION_KEY) before it reaches the database: Postgres only ever holds
 * ciphertext. The app role can read its own tenant's row and never writes it; writes go through the audited
 * SECURITY DEFINER `pulse_op_set_tenant_settings`.
 */
export const tenantSettings = pgTable("tenant_settings", {
  tenantId: uuid("tenant_id")
    .primaryKey()
    .references(() => tenants.id, { onDelete: "cascade" }),
  /** `v1.<iv>.<ciphertext>` (base64url). Never logged, never returned by any API. */
  resendKeyEnc: text("resend_key_enc"),
  resendKeyUpdatedAt: timestamp("resend_key_updated_at", { withTimezone: true }),
  /** Sender address on the client's verified Resend domain, e.g. hello@mail.example.com.au. */
  fromEmail: text("from_email"),
  /** OpenRouter model id for AI reply drafts. Null: the API's default. */
  aiModel: text("ai_model"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const REPLY_DRAFT_STATUSES = ["pending", "sent", "discarded"] as const;

/** Instant response: one suggested reply per enquiry, held until the owner approves it. Never sent automatically. */
export const replyDrafts = pgTable(
  "reply_drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    enquiryId: uuid("enquiry_id").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    status: text("status", { enum: REPLY_DRAFT_STATUSES }).notNull().default("pending"),
    /** `ai`: written by the model. `template`: the built-in fallback (no AI key, cap reached or the model failed). */
    source: text("source", { enum: ["ai", "template"] }).notNull(),
    model: text("model"),
    createdAt: createdAt(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    /** Clerk user id of whoever approved it. */
    sentBy: text("sent_by"),
  },
  (t) => [
    unique("reply_drafts_tenant_enquiry_key").on(t.tenantId, t.enquiryId),
    foreignKey({ columns: [t.tenantId, t.enquiryId], foreignColumns: [enquiries.tenantId, enquiries.id], name: "reply_drafts_enquiry_fk" }).onDelete("cascade"),
    check("reply_drafts_status_check", sql`${t.status} in ('pending','sent','discarded')`),
    check("reply_drafts_source_check", sql`${t.source} in ('ai','template')`),
    check("reply_drafts_body_len", sql`char_length(${t.body}) between 1 and 8000`),
    index("reply_drafts_tenant_created_idx").on(t.tenantId, t.createdAt.desc()),
  ],
);

/** Attribution: where an enquiry came from, worked out once from its journey when the feature is on. */
export const enquiryAttribution = pgTable(
  "enquiry_attribution",
  {
    tenantId: uuid("tenant_id").notNull(),
    enquiryId: uuid("enquiry_id").notNull(),
    /** Normalised source, e.g. google, facebook, direct, or a referring host. */
    source: text("source").notNull(),
    /** organic, cpc, social, email, referral, none or the visitor's own utm_medium. */
    medium: text("medium").notNull(),
    campaign: text("campaign"),
    referrer: text("referrer"),
    landingPage: text("landing_page"),
    utm: jsonb("utm"),
    /** Pages viewed before the enquiry. Only filled when the visitor allowed website tracking. */
    pages: jsonb("pages"),
    trackingConsent: boolean("tracking_consent").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.enquiryId] }),
    foreignKey({ columns: [t.tenantId, t.enquiryId], foreignColumns: [enquiries.tenantId, enquiries.id], name: "enquiry_attribution_enquiry_fk" }).onDelete("cascade"),
    index("enquiry_attribution_source_idx").on(t.tenantId, t.source),
  ],
);

/** Monthly "what your site did for you" emails. One scheduled report per tenant and month; manual sends are logged too. */
export const monthlyReports = pgTable(
  "monthly_reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    /** YYYY-MM (Australia/Brisbane). */
    period: text("period").notNull(),
    kind: text("kind", { enum: ["scheduled", "manual"] }).notNull(),
    stats: jsonb("stats").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check("monthly_reports_period_format", sql`${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    check("monthly_reports_kind_check", sql`${t.kind} in ('scheduled','manual')`),
    uniqueIndex("monthly_reports_scheduled_key").on(t.tenantId, t.period).where(sql`${t.kind} = 'scheduled'`),
  ],
);

/** Consent banner: one row per choice a visitor saves. No IP address, no user agent, no visitor id. */
export const consentLog = pgTable(
  "consent_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    siteId: uuid("site_id").notNull(),
    cookies: boolean("cookies").notNull(),
    tracking: boolean("tracking").notNull(),
    /** Which button: necessary ("Necessary only"), custom ("Save my choices") or all ("Accept both"). */
    action: text("action", { enum: ["necessary", "custom", "all"] }).notNull(),
    /** Version of the banner wording the visitor saw. */
    bannerVersion: integer("banner_version").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId, t.siteId], foreignColumns: [sites.tenantId, sites.id], name: "consent_log_site_fk" }).onDelete("cascade"),
    check("consent_log_action_check", sql`${t.action} in ('necessary','custom','all')`),
    index("consent_log_tenant_created_idx").on(t.tenantId, t.createdAt.desc()),
    index("consent_log_created_idx").on(t.createdAt),
  ],
);

export const SMS_STATUSES = ["queued", "sent", "failed", "blocked"] as const;

/** SMS message log. Every attempt is recorded, including the ones refused (opted out, not configured, feature off). */
export const smsMessages = pgTable(
  "sms_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    enquiryId: uuid("enquiry_id"),
    /** E.164, e.g. +61400111222. */
    toNumber: text("to_number").notNull(),
    body: text("body").notNull(),
    status: text("status", { enum: SMS_STATUSES }).notNull().default("queued"),
    provider: text("provider"),
    providerMessageId: text("provider_message_id"),
    /** Why it was blocked or failed: opted_out, not_configured, feature_off, or the provider's error. */
    error: text("error"),
    createdAt: createdAt(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [
    check("sms_messages_status_check", sql`${t.status} in ('queued','sent','failed','blocked')`),
    check("sms_messages_body_len", sql`char_length(${t.body}) between 1 and 1600`),
    index("sms_messages_tenant_created_idx").on(t.tenantId, t.createdAt.desc()),
  ],
);

/** Spam Act: numbers that replied STOP, per tenant. The send path refuses them. */
export const smsOptOuts = pgTable(
  "sms_opt_outs",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    phone: text("phone").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.phone] }), check("sms_opt_outs_e164", sql`${t.phone} ~ '^[+][1-9][0-9]{6,14}$'`)],
);

export const ANALYTICS_PROVIDERS = ["cloudflare", "ga4"] as const;

/**
 * Where a tenant's website statistics come from (D37): a Cloudflare Web Analytics site or the business's own GA4
 * property. Pulse never collects page views itself (D9); the cron pulls one day of totals per source per run.
 * A source belongs to the tenant, not to a `sites` row: self-serve tenants have analytics before any site.
 */
export const analyticsSources = pgTable(
  "analytics_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: ANALYTICS_PROVIDERS }).notNull(),
    /** Cloudflare Web Analytics site tag (32 hex) or GA4 property id (digits). Not a secret. */
    externalId: text("external_id").notNull(),
    /** What the business calls this website, e.g. its domain. */
    label: text("label").notNull(),
    /** IANA zone that decides which calendar day "yesterday" is. */
    timezone: text("timezone").notNull().default("Australia/Brisbane"),
    /** Newest day stored. Null until the first sync. */
    lastSyncedDate: date("last_synced_date"),
    /** Oldest day stored: history is filled backwards from the first sync, a few days per cron run. */
    oldestSyncedDate: date("oldest_synced_date"),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    /** Short machine code of the last failed sync (e.g. `forbidden`), cleared on success. Never a vendor message. */
    lastError: text("last_error"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("analytics_sources_tenant_id_id_key").on(t.tenantId, t.id),
    unique("analytics_sources_tenant_provider_external_key").on(t.tenantId, t.provider, t.externalId),
    check("analytics_sources_provider_check", sql`${t.provider} in ('cloudflare','ga4')`),
    check("analytics_sources_external_id_check", sql`${t.externalId} ~ '^[A-Za-z0-9_-]{1,64}$'`),
    check("analytics_sources_label_len", sql`char_length(${t.label}) between 1 and 100`),
    index("analytics_sources_due_idx").on(t.lastAttemptAt),
  ],
);

export const ANALYTICS_METRICS = ["visitors", "pageviews", "page", "referrer", "device", "country"] as const;

/**
 * Daily aggregates only, never visitor-level data. `visitors` and `pageviews` have an empty dimension; the other
 * metrics hold the day's top values (dimension = path, referring host, device type or country) with their views.
 */
export const analyticsDaily = pgTable(
  "analytics_daily",
  {
    tenantId: uuid("tenant_id").notNull(),
    sourceId: uuid("source_id").notNull(),
    date: date("date").notNull(),
    metric: text("metric", { enum: ANALYTICS_METRICS }).notNull(),
    dimension: text("dimension").notNull().default(""),
    value: integer("value").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.sourceId, t.date, t.metric, t.dimension] }),
    foreignKey({ columns: [t.tenantId, t.sourceId], foreignColumns: [analyticsSources.tenantId, analyticsSources.id], name: "analytics_daily_source_fk" }).onDelete("cascade"),
    check("analytics_daily_metric_check", sql`${t.metric} in ('visitors','pageviews','page','referrer','device','country')`),
    check("analytics_daily_value_check", sql`${t.value} >= 0`),
    check("analytics_daily_dimension_len", sql`char_length(${t.dimension}) <= 300`),
  ],
);

/** What a business can edit on its website (D38). */
export const CONTENT_KINDS = ["gallery", "product", "post"] as const;
export const CONTENT_STATUSES = ["draft", "published"] as const;

/**
 * Site content a business edits in the dashboard (D38): gallery images, products and blog posts. One table:
 * the kinds share almost every field, and a new kind is a new enum value, not a new table. Only `published`
 * rows are ever served to the public endpoint.
 */
export const contentItems = pgTable(
  "content_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: CONTENT_KINDS }).notNull(),
    /** URL part, unique per tenant and kind. */
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull().default(""),
    /** Markdown. Rendered by the website, never as raw HTML by Pulse. */
    body: text("body").notNull().default(""),
    /** https URL of the image: an upload served by Pulse (R2) or any address the business pastes. */
    imageUrl: text("image_url"),
    imageAlt: text("image_alt").notNull().default(""),
    /** Products only, in cents (AUD). Null = no price shown. */
    priceCents: integer("price_cents"),
    status: text("status", { enum: CONTENT_STATUSES }).notNull().default("draft"),
    /** Order within a kind, lowest first. */
    position: integer("position").notNull().default(0),
    /** When it was first published. */
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("content_items_tenant_id_id_key").on(t.tenantId, t.id),
    unique("content_items_tenant_kind_slug_key").on(t.tenantId, t.kind, t.slug),
    index("content_items_list_idx").on(t.tenantId, t.kind, t.position),
    check("content_items_kind_check", sql`${t.kind} in ('gallery','product','post')`),
    check("content_items_status_check", sql`${t.status} in ('draft','published')`),
    check("content_items_slug_check", sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(${t.slug}) <= 80`),
    check("content_items_title_len", sql`char_length(${t.title}) between 1 and 140`),
    check("content_items_summary_len", sql`char_length(${t.summary}) <= 300`),
    check("content_items_body_len", sql`char_length(${t.body}) <= 20000`),
    check("content_items_image_url_check", sql`${t.imageUrl} is null or (${t.imageUrl} ~ '^https://' and char_length(${t.imageUrl}) <= 600)`),
    check("content_items_image_alt_len", sql`char_length(${t.imageAlt}) <= 200`),
    check("content_items_price_check", sql`${t.priceCents} is null or ${t.priceCents} between 0 and 100000000`),
  ],
);

export const schema = {
  contentItems,
  tenants,
  sites,
  siteKeys,
  enquiries,
  enquiryNotes,
  emailSuppressions,
  operatorAudit,
  linkRequests,
  subscriptions,
  entitlementOverrides,
  billingEvents,
  planFeatures,
  tenantSettings,
  replyDrafts,
  enquiryAttribution,
  monthlyReports,
  consentLog,
  smsMessages,
  smsOptOuts,
  analyticsSources,
  analyticsDaily,
};

/**
 * AI drafts (D39): how many drafts a tenant has asked for on one UTC day. This is the only thing stored about a
 * draft: no prompt, no output. It caps spend per tenant whatever the AI provider charges.
 */
export const aiUsage = pgTable(
  "ai_usage",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    /** UTC day. */
    day: date("day").notNull(),
    drafts: integer("drafts").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.day] }), check("ai_usage_drafts_check", sql`${t.drafts} >= 0`)],
);

export const PROBLEM_REPORT_STATUSES = ["open", "resolved"] as const;

/**
 * "Report a problem" (D57): what a signed-in person in a business typed into the dashboard, for the operator to
 * read in /operator. A support channel, not a product feature. Written and read only through the SECURITY DEFINER
 * functions in 0019 (`pulse_report_problem`, `pulse_op_problem_reports`, `pulse_op_resolve_problem_report`); the
 * app role has no grant on the table.
 */
export const problemReports = pgTable(
  "problem_reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    /** Clerk user id of the person who sent it. */
    userId: text("user_id").notNull(),
    /** The dashboard path they were on, e.g. "/settings". Display only. */
    page: text("page").notNull(),
    message: text("message").notNull(),
    status: text("status", { enum: PROBLEM_REPORT_STATUSES }).notNull().default("open"),
    createdAt: createdAt(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [
    index("problem_reports_created_idx").on(t.createdAt.desc()),
    index("problem_reports_tenant_idx").on(t.tenantId, t.createdAt.desc()),
    check("problem_reports_status_check", sql`${t.status} in ('open','resolved')`),
    check("problem_reports_page_len", sql`char_length(${t.page}) between 1 and 200`),
    check("problem_reports_message_len", sql`char_length(${t.message}) between 1 and 2000`),
  ],
);

// ---------- Config-driven site data (D67) ----------

/**
 * The config a website published about itself: its collections, slots and features. Shape: SiteConfig in
 * @rebirth-wd/shared. One row per site, written when Pulse reads the site's /pulse.config.json.
 */
export const siteConfigs = pgTable(
  "site_configs",
  {
    siteId: uuid("site_id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    /** Null until a read has worked once. */
    config: jsonb("config"),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    /** Why the last read failed. Null when it worked. The last good config stays in use. */
    error: text("error"),
  },
  (t) => [
    foreignKey({ name: "site_configs_site_fk", columns: [t.tenantId, t.siteId], foreignColumns: [sites.tenantId, sites.id] }).onDelete("cascade"),
    check("site_configs_error_len", sql`${t.error} is null or char_length(${t.error}) <= 500`),
    check("site_configs_config_check", sql`${t.config} is null or pg_column_size(${t.config}) <= 131072`),
  ],
);

export const ENTRY_STATUSES = ["draft", "published"] as const;

/**
 * One entry of a collection a website declared in its site config (a blog post, a team member). The fields are
 * the site's own, so the values are JSON, checked against the config by the API before every write.
 */
export const siteEntries = pgTable(
  "site_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    siteId: uuid("site_id").notNull(),
    /** The collection's key in the site config. */
    collection: text("collection").notNull(),
    values: jsonb("values").notNull(),
    status: text("status", { enum: ENTRY_STATUSES }).notNull().default("draft"),
    /** Order within a collection, lowest first. */
    position: integer("position").notNull().default(0),
    /** When it was first published. */
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("site_entries_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({ name: "site_entries_site_fk", columns: [t.tenantId, t.siteId], foreignColumns: [sites.tenantId, sites.id] }).onDelete("cascade"),
    index("site_entries_list_idx").on(t.tenantId, t.siteId, t.collection, t.position),
    check("site_entries_collection_check", sql`${t.collection} ~ '^[a-z][a-z0-9_-]{0,39}$'`),
    check("site_entries_status_check", sql`${t.status} in ('draft','published')`),
    check("site_entries_values_check", sql`jsonb_typeof(${t.values}) = 'object' and pg_column_size(${t.values}) <= 65536`),
  ],
);

/** One single value a website declared in its site config (opening hours, phone, a banner message). */
export const siteSlots = pgTable(
  "site_slots",
  {
    tenantId: uuid("tenant_id").notNull(),
    siteId: uuid("site_id").notNull(),
    /** The slot's key in the site config. */
    key: text("key").notNull(),
    value: jsonb("value").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "site_slots_pkey", columns: [t.siteId, t.key] }),
    foreignKey({ name: "site_slots_site_fk", columns: [t.tenantId, t.siteId], foreignColumns: [sites.tenantId, sites.id] }).onDelete("cascade"),
    check("site_slots_key_check", sql`${t.key} ~ '^[a-z][a-z0-9_-]{0,39}$'`),
    check("site_slots_value_check", sql`pg_column_size(${t.value}) <= 65536`),
  ],
);

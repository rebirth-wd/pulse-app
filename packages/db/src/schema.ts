/**
 * Drizzle schema (D3). Tables only: roles, RLS (ENABLE + FORCE), policies and SECURITY DEFINER lookups
 * live in the hand-written migration `migrations/0001_rls.sql` (D2), because drizzle-kit cannot emit FORCE.
 *
 * Every tenant-owned table has `tenant_id`, a `(tenant_id, id)` unique key and composite foreign keys,
 * so a row can never point at another tenant's row.
 */
import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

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

export const ENQUIRY_STATUSES = ["new", "contacted", "quoted", "won", "lost"] as const;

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
    check("enquiries_status_check", sql`${t.status} in ('new','contacted','quoted','won','lost')`),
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
    module: text("module", { enum: MODULE_KEYS }).notNull(),
    /** true adds the module, false removes it. */
    granted: boolean("granted").notNull(),
    reason: text("reason"),
    /** Clerk user id of the operator. */
    byUserId: text("by_user_id"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.module] }), check("entitlement_overrides_module_check", sql`${t.module} in ('analytics','enquiries','content','ai')`)],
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

export const schema = {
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
};

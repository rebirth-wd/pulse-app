/**
 * Phase 1 prototype contract: per-client feature toggles, instant response, attribution, the consent banner
 * and the operator's per-client settings. Everything here is additive to v1.
 *
 * A feature is OFF for every business until the operator switches it on. Features are not plan modules:
 * they live beside them (`Entitlements.features`) and a plan never turns one on.
 */
import { z } from "zod";
import { CONSENT_BANNER_VERSION } from "./constants";
import { SiteKey } from "./core";

export { CONSENT_BANNER_VERSION };

export const FEATURE_KEYS = ["instant-response", "consent-banner", "attribution", "sms"] as const;
export const FeatureKey = z.enum(FEATURE_KEYS);
export type FeatureKey = z.infer<typeof FeatureKey>;

export const FEATURE_LABELS: Record<FeatureKey, string> = {
  "instant-response": "Instant response",
  "consent-banner": "Consent banner",
  attribution: "Attribution and reporting",
  sms: "SMS",
};

/** One line each, shown beside the toggle in the operator console. */
export const FEATURE_SUMMARIES: Record<FeatureKey, string> = {
  "instant-response": "Suggested reply held for the owner's approval, and the response clock.",
  "consent-banner": "Cookie and website-tracking choices on the client's site. Nothing optional runs before the visitor chooses.",
  attribution: "Where each enquiry came from, a sources report and the monthly email to the owner.",
  sms: "Text messages to enquirers. Needs an SMS provider.",
};

// ---------- Consent banner (public, called by <pulse-consent>) ----------

/** GET /v1/consent/config?key=pk_... `enabled: false` means: render nothing, behave as before. */
export const ConsentConfig = z.object({
  enabled: z.boolean(),
  siteName: z.string(),
  privacyUrl: z.string(),
  /** Version of the banner wording. A higher version asks returning visitors again. */
  version: z.number().int(),
});
export type ConsentConfig = z.infer<typeof ConsentConfig>;

export const ConsentAction = z.enum(["necessary", "custom", "all"]);
export type ConsentAction = z.infer<typeof ConsentAction>;

/** What a visitor allowed. Both false is a valid, complete choice ("Necessary only"). */
export const VisitorConsent = z.object({ cookies: z.boolean(), tracking: z.boolean() });
export type VisitorConsent = z.infer<typeof VisitorConsent>;

/** POST /v1/consent: logs one choice with a server timestamp. No visitor id, IP address or user agent is stored. */
export const ConsentRecord = VisitorConsent.extend({
  siteKey: SiteKey,
  action: ConsentAction,
  version: z.number().int().min(1).max(1000),
});
export type ConsentRecord = z.infer<typeof ConsentRecord>;

export const ConsentRecorded = z.object({ id: z.string().uuid(), at: z.string() });
export type ConsentRecorded = z.infer<typeof ConsentRecorded>;

// ---------- Instant response (dashboard) ----------

export const ReplyDraftStatus = z.enum(["pending", "sent", "discarded"]);
export type ReplyDraftStatus = z.infer<typeof ReplyDraftStatus>;

export const ReplyDraft = z.object({
  id: z.string().uuid(),
  enquiryId: z.string().uuid(),
  subject: z.string(),
  body: z.string(),
  status: ReplyDraftStatus,
  /** `ai`: written by the model. `template`: the built-in wording (no AI key, daily cap reached, or the model failed). */
  source: z.enum(["ai", "template"]),
  createdAt: z.string(),
  sentAt: z.string().nullable(),
});
export type ReplyDraft = z.infer<typeof ReplyDraft>;

/** GET /v1/dashboard/instant-response/enquiries/:id/draft */
export const ReplyDraftState = z.object({
  /** Null while the draft is still being written (a few seconds after the enquiry) or for older enquiries. */
  draft: ReplyDraft.nullable(),
  /** False when Pulse cannot email this enquirer (no sender set up for the business, or they unsubscribed). */
  canSend: z.boolean(),
  /** Why not, for the owner. */
  blocked: z.enum(["email_not_configured", "unsubscribed"]).nullable(),
});
export type ReplyDraftState = z.infer<typeof ReplyDraftState>;

/** POST /v1/dashboard/instant-response/enquiries/:id/draft/send. The owner may edit the text before approving. */
export const ReplyDraftSend = z.object({
  subject: z.string().trim().min(1, "Add a subject.").max(200),
  body: z.string().trim().min(1, "Write the reply first.").max(6000),
});
export type ReplyDraftSend = z.infer<typeof ReplyDraftSend>;

/** GET /v1/dashboard/instant-response/clock: time from enquiry to first reply over the last `days`. */
export const ResponseClock = z.object({
  days: z.number().int(),
  repliedCount: z.number().int(),
  waitingCount: z.number().int(),
  averageSeconds: z.number().int().nullable(),
  medianSeconds: z.number().int().nullable(),
  /** ISO time of the oldest enquiry still waiting for a first reply. */
  oldestWaitingAt: z.string().nullable(),
});
export type ResponseClock = z.infer<typeof ResponseClock>;

// ---------- Attribution (dashboard) ----------

export const SourceStat = z.object({
  source: z.string(),
  medium: z.string(),
  /** Human name, e.g. "Google search", "Facebook", "Direct". */
  label: z.string(),
  enquiries: z.number().int(),
  won: z.number().int(),
  wonValue: z.number().int(),
});
export type SourceStat = z.infer<typeof SourceStat>;

/** GET /v1/dashboard/attribution/sources?days=90 */
export const SourcesReport = z.object({ days: z.number().int(), total: z.number().int(), sources: z.array(SourceStat) });
export type SourcesReport = z.infer<typeof SourcesReport>;

/** GET /v1/dashboard/attribution/enquiries/:id. `attribution: null` for enquiries from before the feature was on. */
export const EnquiryAttribution = z.object({
  source: z.string(),
  medium: z.string(),
  label: z.string(),
  campaign: z.string().nullable(),
  referrer: z.string().nullable(),
  landingPage: z.string().nullable(),
  /** Pages viewed before the enquiry. Empty unless the visitor allowed website tracking. */
  pages: z.array(z.string()),
  trackingConsent: z.boolean(),
});
export type EnquiryAttribution = z.infer<typeof EnquiryAttribution>;
export const EnquiryAttributionState = z.object({ attribution: EnquiryAttribution.nullable() });
export type EnquiryAttributionState = z.infer<typeof EnquiryAttributionState>;

// ---------- Operator: per-client toggles and settings ----------

export const TenantFeature = z.object({
  key: FeatureKey,
  label: z.string(),
  summary: z.string(),
  enabled: z.boolean(),
  /** False: the toggle cannot be switched on yet (SMS without a provider). */
  available: z.boolean(),
  /** Shown instead of the switch state when not available, e.g. "Not configured". */
  note: z.string().nullable(),
});
export type TenantFeature = z.infer<typeof TenantFeature>;

/** GET /v1/operator/tenants/:id/features. The Resend key is never returned: only whether one is saved. */
export const TenantFeatures = z.object({
  features: z.array(TenantFeature),
  settings: z.object({
    fromEmail: z.string().nullable(),
    aiModel: z.string().nullable(),
    /** What drafts use when `aiModel` is empty. */
    aiModelDefault: z.string(),
    resendKeySet: z.boolean(),
    resendKeyUpdatedAt: z.string().nullable(),
    /** False when the API has no SETTINGS_ENCRYPTION_KEY, so a key cannot be stored yet. */
    canStoreKeys: z.boolean(),
  }),
});
export type TenantFeatures = z.infer<typeof TenantFeatures>;

/** PUT /v1/operator/tenants/:id/features/:key */
export const FeatureToggle = z.object({ enabled: z.boolean() });
export type FeatureToggle = z.infer<typeof FeatureToggle>;

const blankToNull = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v ? v : null));

/**
 * PUT /v1/operator/tenants/:id/settings. `resendApiKey`: leave out to keep the saved key, a string to replace it,
 * null to remove it.
 */
export const TenantSettingsUpdate = z.object({
  fromEmail: blankToNull(200).refine((v) => v === null || /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v), "Enter an address like hello@mail.example.com.au."),
  aiModel: blankToNull(120).refine((v) => v === null || /^[A-Za-z0-9._:/-]+$/.test(v), "Enter an OpenRouter model id, like vendor/model."),
  resendApiKey: z
    .string()
    .trim()
    .regex(/^re_[A-Za-z0-9_-]{8,200}$/, "A Resend API key starts with re_.")
    .nullable()
    .optional(),
});
export type TenantSettingsUpdate = z.input<typeof TenantSettingsUpdate>;

/** POST /v1/operator/tenants/:id/monthly-report: "send now" for testing. Covers the month so far. */
export const MonthlyReportQueued = z.object({ queued: z.literal(true), period: z.string() });
export type MonthlyReportQueued = z.infer<typeof MonthlyReportQueued>;

// ---------- SMS (dashboard; backend only for now, the feature cannot be switched on without a provider) ----------

/** POST /v1/dashboard/sms/messages. Australian mobiles in any common form, or E.164. */
export const SmsCreate = z.object({
  to: z.string().trim().min(6, "Enter a mobile number like 0412 345 678.").max(24),
  body: z.string().trim().min(1, "Write the message first.").max(1530),
  enquiryId: z.string().uuid().optional(),
});
export type SmsCreate = z.infer<typeof SmsCreate>;

export const SmsMessage = z.object({
  id: z.string().uuid(),
  to: z.string(),
  body: z.string(),
  /** `blocked`: not sent on purpose; `error` says why (opted_out, not_configured, feature_off). */
  status: z.enum(["queued", "sent", "failed", "blocked"]),
  error: z.string().nullable(),
  enquiryId: z.string().uuid().nullable(),
  createdAt: z.string(),
  sentAt: z.string().nullable(),
});
export type SmsMessage = z.infer<typeof SmsMessage>;
export const SmsMessageList = z.object({ items: z.array(SmsMessage) });
export type SmsMessageList = z.infer<typeof SmsMessageList>;

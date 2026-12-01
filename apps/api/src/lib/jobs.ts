/**
 * Queue message shapes. D10 said "email jobs only"; the Phase 1 prototype widens that to slow work that must
 * not run inside a request (see P7 in DECISIONS.md): one `enquiry.created` event per enquiry when the
 * business has any feature on, the monthly report email and SMS sends. Still never page views.
 * Producers and the consuming module agree on these; nothing else is shared between modules.
 */
import type { FeatureKey } from "@rebirth-wd/shared";

export type Job =
  | { type: "email.business_alert"; tenantId: string; enquiryId: string }
  | { type: "email.lead_confirmation"; tenantId: string; enquiryId: string }
  | { type: "email.overdue_digest"; tenantId: string; enquiryIds: string[] }
  /**
   * A new enquiry was stored. Sent only when the business has at least one feature on; `features` is the list at
   * that moment. Feature modules subscribe through `on` in their PulseModule and must be idempotent.
   */
  | { type: "enquiry.created"; tenantId: string; enquiryId: string; features: FeatureKey[]; trackingConsent: boolean | null }
  /** `scheduled`: last calendar month, once. `manual`: the operator's "send now", this month so far. */
  | { type: "email.monthly_report"; tenantId: string; period: string; kind: "scheduled" | "manual" }
  | { type: "sms.send"; tenantId: string; messageId: string }
  /** A business sent a problem report (D57, D59). Tells the Pulse support address; sent only when SUPPORT_EMAIL is set. */
  | { type: "email.problem_report"; tenantId: string; page: string; message: string };

export type JobType = Job["type"];

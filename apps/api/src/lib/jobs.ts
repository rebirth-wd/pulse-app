/**
 * Queue message shapes (D10: queues carry email jobs only, never page views).
 * Producers and the consuming module agree on these; nothing else is shared between modules.
 */
export type Job =
  | { type: "email.business_alert"; tenantId: string; enquiryId: string }
  | { type: "email.lead_confirmation"; tenantId: string; enquiryId: string }
  | { type: "email.overdue_digest"; tenantId: string; enquiryIds: string[] };

/**
 * "Report a problem" contract (D57). A signed-in person in a business sends a report from the dashboard
 * (POST /v1/dashboard/support/reports); the operator reads and closes reports under /v1/operator/problem-reports.
 */
import { z } from "zod";

export const PROBLEM_REPORT_MAX = 2000;

export const ProblemReportCreate = z.object({
  message: z.string().trim().min(1, "Tell us what went wrong.").max(PROBLEM_REPORT_MAX, `Keep it under ${PROBLEM_REPORT_MAX} characters.`),
  /** The dashboard path the person was on. Display only. */
  page: z.string().trim().min(1).max(200),
});
export type ProblemReportCreate = z.infer<typeof ProblemReportCreate>;

export const ProblemReportSent = z.object({ ok: z.literal(true) });
export type ProblemReportSent = z.infer<typeof ProblemReportSent>;

export const ProblemReportStatus = z.enum(["open", "resolved"]);
export type ProblemReportStatus = z.infer<typeof ProblemReportStatus>;

/** A report as the operator sees it. */
export const ProblemReport = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  tenantName: z.string(),
  /** Clerk user id of the person who sent it. */
  userId: z.string(),
  page: z.string(),
  message: z.string(),
  status: ProblemReportStatus,
  /** ISO times. */
  createdAt: z.string(),
  resolvedAt: z.string().nullable(),
});
export type ProblemReport = z.infer<typeof ProblemReport>;

export const ProblemReportList = z.object({ items: z.array(ProblemReport), open: z.number().int().nonnegative() });
export type ProblemReportList = z.infer<typeof ProblemReportList>;

export const ProblemReportResolve = z.object({ resolved: z.boolean() });
export type ProblemReportResolve = z.infer<typeof ProblemReportResolve>;

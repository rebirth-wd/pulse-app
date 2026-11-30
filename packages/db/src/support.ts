/**
 * "Report a problem" (D57): a signed-in person in a business tells the operator something is wrong. Thin wrappers
 * over the SECURITY DEFINER functions in migration 0019; the app role has no grant on `problem_reports`.
 * `reportProblem` must be given the tenant and user of a verified session, never values from a request.
 */
import type { PgClient } from "./client";

export const SUPPORT_ERRORS = ["tenant_not_found", "too_many_reports", "report_not_found"] as const;
export type SupportErrorCode = (typeof SUPPORT_ERRORS)[number];

export class SupportError extends Error {
  constructor(public code: SupportErrorCode) {
    super(code);
    this.name = "SupportError";
  }
}

async function run<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    const msg = (e as { message?: string }).message;
    if ((SUPPORT_ERRORS as readonly string[]).includes(msg ?? "")) throw new SupportError(msg as SupportErrorCode);
    throw e;
  }
}

export interface ProblemReportRow {
  id: string;
  tenantId: string;
  tenantName: string;
  userId: string;
  page: string;
  message: string;
  status: "open" | "resolved";
  createdAt: Date;
  resolvedAt: Date | null;
}

/** Saves a report and returns its id. Throws `too_many_reports` after 10 from one business in 24 hours. */
export async function reportProblem(client: PgClient, i: { tenantId: string; userId: string; page: string; message: string }): Promise<string> {
  const { rows } = await run(client.query<{ id: string }>("SELECT pulse_report_problem($1, $2, $3, $4) AS id", [i.tenantId, i.userId, i.page, i.message]));
  return rows[0]!.id;
}

/** Operator: open reports first, then newest. */
export async function problemReports(client: PgClient, max = 50): Promise<ProblemReportRow[]> {
  const { rows } = await client.query<Record<string, unknown>>("SELECT * FROM pulse_op_problem_reports($1)", [max]);
  return rows.map((r) => ({
    id: r.id as string,
    tenantId: r.tenant_id as string,
    tenantName: r.tenant_name as string,
    userId: r.user_id as string,
    page: r.page as string,
    message: r.message as string,
    status: r.status as "open" | "resolved",
    createdAt: r.created_at as Date,
    resolvedAt: (r.resolved_at as Date | null) ?? null,
  }));
}

export async function openProblemReportCount(client: PgClient): Promise<number> {
  const { rows } = await client.query<{ n: number }>("SELECT pulse_op_open_problem_reports() AS n");
  return Number(rows[0]!.n);
}

/** Operator: mark a report resolved, or open again. Audited. `actor` is the operator's Clerk user id. */
export async function resolveProblemReport(client: PgClient, actor: string, reportId: string, resolved: boolean): Promise<void> {
  await run(client.query("SELECT pulse_op_resolve_problem_report($1, $2, $3)", [actor, reportId, resolved]));
}

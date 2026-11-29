/**
 * Operator (super-admin) and link-request entry points (D28-D31). Thin wrappers over the SECURITY DEFINER
 * functions in migrations/0005_operator_functions.sql: the app role never bypasses RLS and never touches
 * operator_audit or link_requests directly. Callers must have verified the operator's session first.
 */
import type { PgClient } from "./client";

/** Errors raised by the SQL functions, by message. Anything else is unexpected and rethrown as is. */
export const OPERATOR_ERRORS = ["invalid_org_id", "org_in_use", "tenant_not_found", "request_not_found", "site_key_in_use", "too_many_requests"] as const;
export type OperatorErrorCode = (typeof OPERATOR_ERRORS)[number];

export class OperatorError extends Error {
  constructor(public code: OperatorErrorCode) {
    super(code);
    this.name = "OperatorError";
  }
}

async function run<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    const msg = (e as { message?: string }).message;
    if ((OPERATOR_ERRORS as readonly string[]).includes(msg ?? "")) throw new OperatorError(msg as OperatorErrorCode);
    throw e;
  }
}

export type OrgAccess =
  | { state: "linked"; tenantId: string; suspended: boolean }
  | { state: "unlinked"; request: "pending" | "declined" | null };

/** Dashboard entry point: what a verified Clerk org id may do. */
export async function orgAccess(client: PgClient, orgId: string): Promise<OrgAccess> {
  const { rows } = await client.query<{ tenant_id: string | null; suspended: boolean; request_status: "pending" | "declined" | null }>(
    "SELECT tenant_id, suspended, request_status FROM pulse_org_access($1)",
    [orgId],
  );
  const linked = rows.find((r) => r.tenant_id);
  if (linked) return { state: "linked", tenantId: linked.tenant_id!, suspended: linked.suspended };
  return { state: "unlinked", request: rows[0]?.request_status ?? null };
}

/** "Link this business" button. Ids from the verified token only; orgName is display-only. */
export async function requestLink(client: PgClient, orgId: string, userId: string, orgName: string): Promise<"linked" | "pending"> {
  const { rows } = await run(client.query<{ s: "linked" | "pending" }>("SELECT pulse_request_link($1, $2, $3) AS s", [orgId, userId, orgName]));
  return rows[0]!.s;
}

export interface OperatorTenantRow {
  id: string;
  name: string;
  notifyEmail: string;
  clerkOrgId: string | null;
  suspendedAt: Date | null;
  createdAt: Date;
  siteKeys: string[];
  leadCount: number;
  newCount: number;
  overdueCount: number;
  lastLeadAt: Date | null;
}

export interface LinkRequestRow {
  orgId: string;
  userId: string;
  orgName: string;
  status: "pending" | "declined";
  requestedAt: Date;
}

/** Bell feed row. No lead contact details by design (D29). */
export interface OperatorLeadRow {
  id: string;
  tenantId: string;
  tenantName: string;
  projectLabel: string;
  suburb: string | null;
  status: string;
  createdAt: Date;
}

export interface AuditRow {
  id: string;
  actor: string;
  action: string;
  tenantId: string | null;
  detail: Record<string, unknown>;
  createdAt: Date;
}

export interface NewTenantInput {
  name: string;
  notifyEmail: string;
  siteKey: string;
  siteName: string;
  allowedOrigins: string[];
  privacyUrl: string;
  consentText: string;
  formConfig: unknown;
  orgId: string | null;
}

/** Operator repository. `actor` is the verified operator's Clerk user id; it is written to every audit row. */
export function operatorRepo(client: PgClient, actor: string) {
  return {
    async tenants(): Promise<OperatorTenantRow[]> {
      const { rows } = await client.query<Record<string, unknown>>("SELECT * FROM pulse_op_tenants()");
      return rows.map((r) => ({
        id: r.id as string,
        name: r.name as string,
        notifyEmail: r.notify_email as string,
        clerkOrgId: (r.clerk_org_id as string | null) ?? null,
        suspendedAt: (r.suspended_at as Date | null) ?? null,
        createdAt: r.created_at as Date,
        siteKeys: r.site_keys as string[],
        leadCount: Number(r.lead_count),
        newCount: Number(r.new_count),
        overdueCount: Number(r.overdue_count),
        lastLeadAt: (r.last_lead_at as Date | null) ?? null,
      }));
    },
    async linkRequests(): Promise<LinkRequestRow[]> {
      const { rows } = await client.query<Record<string, unknown>>("SELECT * FROM pulse_op_link_requests()");
      return rows.map((r) => ({
        orgId: r.org_id as string,
        userId: r.user_id as string,
        orgName: r.org_name as string,
        status: r.status as "pending" | "declined",
        requestedAt: r.requested_at as Date,
      }));
    },
    async recentLeads(max = 20): Promise<OperatorLeadRow[]> {
      const { rows } = await client.query<Record<string, unknown>>("SELECT * FROM pulse_op_recent_leads($1)", [max]);
      return rows.map((r) => ({
        id: r.id as string,
        tenantId: r.tenant_id as string,
        tenantName: r.tenant_name as string,
        projectLabel: r.project_label as string,
        suburb: (r.suburb as string | null) ?? null,
        status: r.status as string,
        createdAt: r.created_at as Date,
      }));
    },
    async audit(max = 50): Promise<AuditRow[]> {
      const { rows } = await client.query<Record<string, unknown>>("SELECT * FROM pulse_op_audit($1)", [max]);
      return rows.map((r) => ({
        id: r.id as string,
        actor: r.actor as string,
        action: r.action as string,
        tenantId: (r.tenant_id as string | null) ?? null,
        detail: r.detail as Record<string, unknown>,
        createdAt: r.created_at as Date,
      }));
    },
    async link(tenantId: string, orgId: string): Promise<void> {
      await run(client.query("SELECT pulse_op_link($1, $2, $3)", [actor, tenantId, orgId]));
    },
    async unlink(tenantId: string): Promise<void> {
      await run(client.query("SELECT pulse_op_unlink($1, $2)", [actor, tenantId]));
    },
    async setSuspended(tenantId: string, suspended: boolean): Promise<void> {
      await run(client.query("SELECT pulse_op_set_suspended($1, $2, $3)", [actor, tenantId, suspended]));
    },
    async declineRequest(orgId: string): Promise<void> {
      await run(client.query("SELECT pulse_op_decline_request($1, $2)", [actor, orgId]));
    },
    async createTenant(i: NewTenantInput): Promise<{ tenantId: string; siteId: string }> {
      const { rows } = await run(
        client.query<{ tenant_id: string; site_id: string }>("SELECT * FROM pulse_op_create_tenant($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)", [
          actor,
          i.name,
          i.notifyEmail,
          i.siteKey,
          i.siteName,
          i.allowedOrigins,
          i.privacyUrl,
          i.consentText,
          JSON.stringify(i.formConfig),
          i.orgId,
        ]),
      );
      return { tenantId: rows[0]!.tenant_id, siteId: rows[0]!.site_id };
    },
  };
}

export type OperatorRepo = ReturnType<typeof operatorRepo>;

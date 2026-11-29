/**
 * "Add your website" (D42): the one way the app adds a site and its public key for a tenant. A thin wrapper over
 * SECURITY DEFINER `pulse_tenant_add_site` (migration 0009); the app role has no insert on sites or site_keys.
 * The caller must pass the tenant id of a verified org admin's session, never one from a request.
 */
import type { PgClient } from "./client";

export const ADD_SITE_ERRORS = ["tenant_not_found", "site_limit", "notify_email_required", "site_key_in_use"] as const;
export type AddSiteErrorCode = (typeof ADD_SITE_ERRORS)[number];

export class AddSiteError extends Error {
  constructor(public code: AddSiteErrorCode) {
    super(code);
    this.name = "AddSiteError";
  }
}

export interface AddSiteInput {
  tenantId: string;
  /** Clerk user id of the admin, for the audit row. */
  userId: string;
  siteKey: string;
  name: string;
  allowedOrigins: string[];
  privacyUrl: string;
  consentText: string;
  formConfig: unknown;
  /** Stored as the tenant's alert email only when it has none yet. */
  notifyEmail: string | null;
  /** The plan's site limit. */
  maxSites: number;
}

/** Returns the new site's id. */
export async function addSite(client: PgClient, i: AddSiteInput): Promise<string> {
  try {
    const { rows } = await client.query<{ id: string }>("SELECT pulse_tenant_add_site($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) AS id", [
      i.tenantId,
      i.userId,
      i.siteKey,
      i.name,
      i.allowedOrigins,
      i.privacyUrl,
      i.consentText,
      JSON.stringify(i.formConfig),
      i.notifyEmail,
      i.maxSites,
    ]);
    return rows[0]!.id;
  } catch (e) {
    const msg = (e as { message?: string }).message;
    if ((ADD_SITE_ERRORS as readonly string[]).includes(msg ?? "")) throw new AddSiteError(msg as AddSiteErrorCode);
    throw e;
  }
}

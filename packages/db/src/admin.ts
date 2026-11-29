/**
 * Owner-role provisioning (onboarding a client). Not used by the Worker, which has no rights to create tenants.
 * `DATABASE_URL_MIGRATIONS=... pnpm --filter @rebirth-wd/db provision path/to/tenant.json`
 */
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { connect, toDb, type PgClient } from "./client";
import { siteKeys, sites, tenants } from "./schema";

export interface ProvisionInput {
  /** clerkOrgId links the tenant to a Clerk Organization (D7, D25). Omit to leave the link as it is. */
  tenant: { name: string; notifyEmail: string; replyToEmail?: string; clerkOrgId?: string };
  site: {
    key: string;
    name: string;
    allowedOrigins: string[];
    privacyUrl: string;
    consentText: string;
    formConfig: unknown;
    turnstileSiteKey?: string | null;
  };
}

/** Idempotent on the site key: re-running updates the site's config instead of creating a second tenant. */
export async function provisionSite(owner: PgClient, input: ProvisionInput): Promise<{ tenantId: string; siteId: string }> {
  const db = toDb(owner);
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(siteKeys).where(eq(siteKeys.key, input.site.key));
    const siteValues = {
      name: input.site.name,
      allowedOrigins: input.site.allowedOrigins,
      privacyUrl: input.site.privacyUrl,
      consentText: input.site.consentText,
      formConfig: input.site.formConfig,
      turnstileSiteKey: input.site.turnstileSiteKey ?? null,
    };
    if (existing) {
      await tx
        .update(tenants)
        .set({
          name: input.tenant.name,
          notifyEmail: input.tenant.notifyEmail,
          replyToEmail: input.tenant.replyToEmail ?? null,
          ...(input.tenant.clerkOrgId ? { clerkOrgId: input.tenant.clerkOrgId } : {}),
        })
        .where(eq(tenants.id, existing.tenantId));
      await tx.update(sites).set(siteValues).where(eq(sites.id, existing.siteId));
      return { tenantId: existing.tenantId, siteId: existing.siteId };
    }
    const [t] = await tx
      .insert(tenants)
      .values({
        name: input.tenant.name,
        notifyEmail: input.tenant.notifyEmail,
        replyToEmail: input.tenant.replyToEmail ?? null,
        clerkOrgId: input.tenant.clerkOrgId ?? null,
      })
      .returning({ id: tenants.id });
    const [s] = await tx
      .insert(sites)
      .values({ ...siteValues, tenantId: t!.id })
      .returning({ id: sites.id });
    await tx.insert(siteKeys).values({ key: input.site.key, tenantId: t!.id, siteId: s!.id });
    return { tenantId: t!.id, siteId: s!.id };
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.DATABASE_URL_MIGRATIONS;
  const file = process.argv[2];
  if (!url || !file) throw new Error("usage: DATABASE_URL_MIGRATIONS=... provision <tenant.json>");
  const client = await connect(url);
  try {
    console.log(await provisionSite(client, JSON.parse(readFileSync(file, "utf8")) as ProvisionInput));
  } finally {
    await client.end();
  }
}

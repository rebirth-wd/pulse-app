import { inTenant, type EnquiryRow, type PgClient } from "@rebirth-wd/db";
import { estimateFor, type EnquiryCreateParsed } from "@rebirth-wd/shared";
import type { LoadedSite } from "../../lib/site";

export class UnknownProjectError extends Error {}

/** Validates the answers against the site's own form config, computes the ballpark server-side, stores the lead. */
export async function createEnquiry(client: PgClient, site: LoadedSite, input: EnquiryCreateParsed): Promise<EnquiryRow> {
  const form = site.config.form;
  const project = form.projects.find((p) => p.value === input.project);
  if (!project) throw new UnknownProjectError();
  const est = estimateFor(form, input.project);
  // Consent banner on: pages viewed are kept only when the visitor allowed website tracking. The widget already
  // leaves them out; this is the server-side backstop.
  const journey = input.journey && site.features.includes("consent-banner") && input.visitorConsent?.tracking !== true ? { ...input.journey, pages: [] } : input.journey;
  const inList = (v: string | undefined, list: string[]) => (v && list.includes(v) ? v : null);
  return inTenant(client, site.tenantId, (r) =>
    r.enquiries.create({
      siteId: site.siteId,
      project: project.value,
      projectLabel: project.label,
      budget: inList(input.budget, form.budgets),
      timing: inList(input.timing, form.timings),
      suburb: input.suburb ?? null,
      name: input.name,
      email: input.email,
      phone: input.phone ?? null,
      message: input.message ?? null,
      consentText: site.config.consentText,
      consentedAt: new Date(),
      estimateMin: est?.min ?? null,
      estimateMax: est?.max ?? null,
      journey: journey ? { ...journey, page: input.page } : input.page ? { page: input.page, pages: [] } : null,
    }),
  );
}

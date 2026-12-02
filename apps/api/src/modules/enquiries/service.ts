import { inTenant, type EnquiryRow, type PgClient } from "@rebirth-wd/db";
import { estimateFor, isRequired, questionsFor, REQUIRABLE_FIELDS, SALES_PROJECT, SALES_PROJECT_LABEL, SUPPLY_PROJECT, SUPPLY_PROJECT_LABEL, type EnquiryCreateParsed } from "@rebirth-wd/shared";
import type { LoadedSite } from "../../lib/site";

export class UnknownProjectError extends Error {}
/** An answer the business made compulsory is missing. `fields` is safe to show to the visitor. */
export class MissingAnswersError extends Error {
  constructor(readonly fields: Record<string, string>) {
    super("missing answers");
  }
}

const MISSING: Record<(typeof REQUIRABLE_FIELDS)[number], string> = {
  budget: "Choose a budget.",
  timing: "Choose when you would like to start.",
  suburb: "Enter the suburb.",
  phone: "Enter a phone number.",
};

/**
 * A sales pitch (D63): the sender said they are offering something to the business. Kept, with the status
 * `sales`, so the business can read it when it likes; the caller sends no alert and no reply.
 */
export async function createSalesPitch(client: PgClient, site: LoadedSite, input: EnquiryCreateParsed): Promise<EnquiryRow> {
  if (!input.message) throw new MissingAnswersError({ message: "Tell us what you are offering." });
  return inTenant(client, site.tenantId, (r) =>
    r.enquiries.create({
      siteId: site.siteId,
      status: "sales",
      project: SALES_PROJECT,
      projectLabel: SALES_PROJECT_LABEL,
      name: input.name,
      email: input.email,
      phone: input.phone ?? null,
      message: input.message ?? null,
      consentText: site.config.consentText,
      consentedAt: new Date(),
      // Where on the site it was sent from, and nothing else: a pitch is not a customer's visit.
      journey: input.page ? { page: input.page, pages: [] } : null,
    }),
  );
}

/**
 * A supply-only order request (D66): the visitor wants a listed item at its fixed price and will fit it
 * themselves. It is a lead like any other (alerted, confirmed, counted); `project` marks which way it came in.
 * The item and price are the website's own price list as the visitor saw it, kept as sent.
 */
export async function createSupplyOrder(client: PgClient, site: LoadedSite, input: EnquiryCreateParsed): Promise<EnquiryRow> {
  if (!input.item) throw new MissingAnswersError({ item: "Choose what you would like to order." });
  const journey = input.journey && site.features.includes("consent-banner") && input.visitorConsent?.tracking !== true ? { ...input.journey, pages: [] } : input.journey;
  return inTenant(client, site.tenantId, (r) =>
    r.enquiries.create({
      siteId: site.siteId,
      project: SUPPLY_PROJECT,
      projectLabel: `${SUPPLY_PROJECT_LABEL}: ${input.item}`,
      suburb: input.suburb ?? null,
      name: input.name,
      email: input.email,
      phone: input.phone ?? null,
      message: input.message ?? null,
      consentText: site.config.consentText,
      consentedAt: new Date(),
      estimateMin: input.itemPrice ?? null,
      estimateMax: input.itemPrice ?? null,
      journey: journey ? { ...journey, page: input.page } : input.page ? { page: input.page, pages: [] } : null,
    }),
  );
}

/** Stored as the answer to a compulsory own question the website's back-up form did not ask (D71). */
export const NOT_ASKED = "Not answered (sent from the website's back-up form)";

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
  const answers = { budget: inList(input.budget, form.budgets), timing: inList(input.timing, form.timings), suburb: input.suburb, phone: input.phone };
  const missing: Record<string, string> = Object.fromEntries(REQUIRABLE_FIELDS.filter((f) => isRequired(form, f) && !answers[f]).map((f) => [f, MISSING[f]]));
  // The business's own questions (D69): only those asked about this project, and only answers on their lists.
  const details: Array<{ question: string; answer: string }> = [];
  for (const q of questionsFor(form, project.value)) {
    const given = input.answers?.[q.id];
    if (given && q.options.includes(given)) details.push({ question: q.label, answer: given });
    else if (q.required && input.fallback) details.push({ question: q.label, answer: NOT_ASKED });
    else if (q.required) missing[`q:${q.id}`] = `Choose an answer: ${q.label}`;
  }
  // The website's back-up form can be behind the dashboard's settings (D71): keep the lead rather than refuse it.
  if (Object.keys(missing).length && !input.fallback) throw new MissingAnswersError(missing);
  return inTenant(client, site.tenantId, (r) =>
    r.enquiries.create({
      siteId: site.siteId,
      project: project.value,
      projectLabel: project.label,
      budget: answers.budget,
      timing: answers.timing,
      suburb: input.suburb ?? null,
      name: input.name,
      email: input.email,
      phone: input.phone ?? null,
      message: input.message ?? null,
      consentText: site.config.consentText,
      consentedAt: new Date(),
      estimateMin: est?.min ?? null,
      estimateMax: est?.max ?? null,
      details: details.length ? details : null,
      journey: journey ? { ...journey, page: input.page } : input.page ? { page: input.page, pages: [] } : null,
    }),
  );
}

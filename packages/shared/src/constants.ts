/** Zod-free constants, safe to import from the browser widget without pulling in zod. */
export const API_VERSION = "v1" as const;
export const JOURNEY_MAX_PAGES = 50;
/** Version of the consent banner wording. Bump it when the wording changes: returning visitors are asked again. */
export const CONSENT_BANNER_VERSION = 1;

/** Questions the business may make compulsory (D63). Project, name, email and consent always are. */
export const REQUIRABLE_FIELDS = ["budget", "timing", "suburb", "phone"] as const;
export type RequirableField = (typeof REQUIRABLE_FIELDS)[number];

/** `project` value sent by someone who says they are selling to the business, not buying from it (D63). */
export const SALES_PROJECT = "sales-pitch";
export const SALES_PROJECT_LABEL = "Sales pitch";
/**
 * `project` value of a lead that asks to buy a listed item at its fixed price, with no installation (D66).
 * The other way in is a quote: any project from the business's own list.
 */
export const SUPPLY_PROJECT = "supply-only";
export const SUPPLY_PROJECT_LABEL = "Supply only";
/** A form sent sooner than this after it appeared was filled in by a script (D63). */
export const MIN_FILL_MS = 3000;

/** The parts of a site's form settings the two rules below read. */
interface FormRules {
  budgets: readonly string[];
  timings: readonly string[];
  required?: readonly RequirableField[];
  salesGate?: boolean;
}

/** Whether a customer must answer this question on this form. A list with nothing to choose from cannot be asked. */
export function isRequired(form: FormRules, field: RequirableField): boolean {
  if (!form.required?.includes(field)) return false;
  if (field === "budget") return form.budgets.length > 0;
  if (field === "timing") return form.timings.length > 0;
  return true;
}

/** Whether the form offers the sales-pitch door. On unless the business shut it. */
export const salesGateOn = (form: FormRules): boolean => form.salesGate !== false;

/** How many questions of its own a business can add to its form (D69). */
export const MAX_FORM_QUESTIONS = 8;

/** The business's own extra questions a visitor who chose `project` is asked, in order (D69). */
export function questionsFor<Q extends { projects?: string[] }>(form: { questions?: Q[] }, project: string | undefined): Q[] {
  return (form.questions ?? []).filter((q) => !q.projects?.length || (!!project && q.projects.includes(project)));
}

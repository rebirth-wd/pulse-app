/**
 * Core v1 contract (health, widget config, enquiries). Re-exported from index.ts.
 * @rebirth-wd/shared: the only contract between widget, dashboard and API.
 * Removing or renaming a field, tightening validation or changing a route's shape is a MAJOR bump.
 * Additive optional fields are minor.
 */
import { z } from "zod";

import { API_VERSION, JOURNEY_MAX_PAGES, MAX_FORM_QUESTIONS, REQUIRABLE_FIELDS } from "./constants";

/** Current API route version. Breaking route changes ship as a new version alongside the old one. */
export { API_VERSION, JOURNEY_MAX_PAGES };
export { isRequired, MAX_FORM_QUESTIONS, MIN_FILL_MS, questionsFor, REQUIRABLE_FIELDS, SALES_PROJECT, SALES_PROJECT_LABEL, salesGateOn, SUPPLY_PROJECT, SUPPLY_PROJECT_LABEL, type RequirableField } from "./constants";

export const HealthResponse = z.object({
  ok: z.literal(true),
  version: z.literal(API_VERSION),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

/** Public site key printed in the page that embeds the widget. Not a secret. */
export const SiteKey = z.string().regex(/^pk_[a-z0-9_]{8,64}$/, "invalid site key");

// ---------- Site form config (per-tenant price bands, D14) ----------

export const ProjectOption = z.object({
  value: z.string().min(1).max(40),
  label: z.string().min(1).max(60),
  /** Ballpark range in whole dollars, from the business's recent jobs. Omit both to show no range. */
  priceMin: z.number().int().nonnegative().optional(),
  priceMax: z.number().int().nonnegative().optional(),
});
export type ProjectOption = z.infer<typeof ProjectOption>;

/**
 * A question the business adds to its own form (D69): "Is the room changing shape?", "House or unit?".
 * Always a choice from the business's own list, so every lead comes in with the same kind of answer.
 */
export const FormQuestion = z.object({
  /** Stable key for the answer. Lower-case letters, digits and hyphens. */
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,29}$/, "Use lower-case letters, digits and hyphens."),
  label: z.string().trim().min(1, "Write the question.").max(120),
  /** `buttons`: one button per answer. `dropdown`: a list to pick from, for a long list of answers. */
  type: z.enum(["buttons", "dropdown"]),
  options: z.array(z.string().trim().min(1).max(60)).min(2, "Give at least two answers to choose from.").max(30),
  /** The visitor cannot skip it. */
  required: z.boolean().optional(),
  /** Asked only when the visitor chose one of these projects. Missing or empty: asked for every project. */
  projects: z.array(z.string().min(1).max(40)).max(20).optional(),
});
export type FormQuestion = z.infer<typeof FormQuestion>;
export const SiteFormConfig = z.object({
  projects: z.array(ProjectOption).min(1).max(20),
  budgets: z.array(z.string().min(1).max(40)).max(20),
  timings: z.array(z.string().min(1).max(40)).max(20),
  /** Shown under the suburb question, e.g. "Most bathrooms take 3 to 4 weeks." */
  reassurance: z.string().max(200).optional(),
  /** Thank-you heading and body after a successful send. */
  thanks: z.object({ title: z.string().max(80), body: z.string().max(400) }).optional(),
  /**
   * Questions a customer must answer (D63). Without it budget, timing, suburb and phone can be skipped.
   * A required budget or timing with an empty list is ignored: there is nothing to choose.
   */
  required: z.array(z.enum(REQUIRABLE_FIELDS)).max(REQUIRABLE_FIELDS.length).optional(),
  /**
   * The "I'm selling something to this business" door (D63). On unless this is false. Someone who takes it is
   * stored with the status `sales`: no alert, no reply, out of the inbox counts.
   */
  salesGate: z.boolean().optional(),
  /** The business's own extra questions, asked after the project (D69). Not asked on a supply-only order or a sales pitch. */
  questions: z.array(FormQuestion).max(MAX_FORM_QUESTIONS).optional(),
});
export type SiteFormConfig = z.infer<typeof SiteFormConfig>;

/** GET /v1/widget/config?key=pk_... */
export const WidgetConfig = z.object({
  siteName: z.string(),
  privacyUrl: z.string().url(),
  consentText: z.string(),
  form: SiteFormConfig,
  /** When set, the widget must render Turnstile and send its token. */
  turnstileSiteKey: z.string().nullable(),
});
export type WidgetConfig = z.infer<typeof WidgetConfig>;

// ---------- Journey (D9: collected in the browser, sent once with the enquiry) ----------

export const Journey = z.object({
  landing: z.string().max(500).optional(),
  referrer: z.string().max(500).optional(),
  utm: z.record(z.string().max(40), z.string().max(200)).optional(),
  device: z.enum(["mobile", "tablet", "desktop"]).optional(),
  pages: z
    .array(z.object({ path: z.string().max(300), at: z.number().int().nonnegative() }))
    .max(JOURNEY_MAX_PAGES),
});
export type Journey = z.infer<typeof Journey>;

// ---------- Enquiries ----------

const trimmed = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) =>
  trimmed(max)
    .optional()
    .transform((v) => (v ? v : undefined));

/** POST /v1/enquiries */
export const EnquiryCreate = z.object({
  siteKey: SiteKey,
  project: trimmed(40).min(1, "Choose the type of project."),
  budget: optionalText(40),
  timing: optionalText(40),
  suburb: optionalText(80),
  name: trimmed(100).min(1, "Enter your name."),
  email: z.string().trim().max(200).email("Enter an email address like name@example.com."),
  phone: optionalText(30).refine((v) => !v || /^[+\d][\d\s()-]{7,}$/.test(v), "Enter a phone number, or leave it blank."),
  message: optionalText(3000),
  /** Must be true. The consent text itself is taken from the site's config on the server. */
  consent: z.literal(true, { error: "Tick the box so we can use your details to reply." }),
  page: optionalText(300),
  journey: Journey.optional(),
  turnstileToken: z.string().max(4096).optional(),
  /**
   * What the visitor chose in the consent banner, when the site shows one. With the banner on, pages viewed are
   * kept only if `tracking` is true.
   */
  visitorConsent: z.object({ cookies: z.boolean(), tracking: z.boolean() }).optional(),
  /** Honeypot. Humans leave it empty. */
  company_website: z.string().max(200).optional(),
  /**
   * `sales`: the sender says they are offering something to the business (D63). `project`, budget and timing
   * are then ignored and a message is required.
   */
  /**
   * `supply`: the sender wants to buy a listed item at its fixed price and fit it themselves (D66). `project`,
   * budget and timing are then ignored; `item` and `itemPrice` say what they picked.
   */
  kind: z.enum(["enquiry", "sales", "supply"]).optional(),
  /**
   * With `kind: "supply"`: the item's name and listed price in whole dollars, as the website showed them. The
   * price list is the website's own, so both are kept as sent: a record of what was asked for, not an invoice.
   */
  item: optionalText(120),
  itemPrice: z.number().int().nonnegative().max(100_000_000).optional(),
  /**
   * Answers to the business's own questions (D69), by question id. The server keeps only answers that are on the
   * question's list, for questions asked about this project.
   */
  answers: z
    .record(z.string().max(30), z.string().trim().max(60))
    .refine((v) => Object.keys(v).length <= MAX_FORM_QUESTIONS, "Too many answers.")
    .optional(),
  /**
   * True when the website's own back-up form sent this (no JavaScript, or the Pulse form could not load; D71).
   * That form is built into the site and can be behind the dashboard's settings, so an enquiry from it is never
   * refused for a compulsory answer it did not ask for: the lead is kept and the question is marked not answered.
   */
  fallback: z.boolean().optional(),
  /** Milliseconds between the form appearing and being sent. Under MIN_FILL_MS is treated as a script. */
  elapsedMs: z.number().int().nonnegative().max(2_147_483_647).optional(),
});
export type EnquiryCreate = z.input<typeof EnquiryCreate>;
export type EnquiryCreateParsed = z.output<typeof EnquiryCreate>;

export const EnquiryCreated = z.object({
  id: z.string().uuid(),
  estimate: z.object({ min: z.number().int(), max: z.number().int() }).nullable(),
});
export type EnquiryCreated = z.infer<typeof EnquiryCreated>;

/** `sales` is a sales pitch, not a lead: declared by the sender or marked by the business (D63). */
export const ENQUIRY_STATUSES = ["new", "contacted", "quoted", "won", "lost", "sales"] as const;
export const EnquiryStatus = z.enum(ENQUIRY_STATUSES);
export type EnquiryStatus = z.infer<typeof EnquiryStatus>;

// ---------- Errors ----------

export const ApiError = z.object({
  error: z.string(),
  /** Field messages, safe to show to the visitor. */
  fields: z.record(z.string(), z.string()).optional(),
});
export type ApiError = z.infer<typeof ApiError>;

/** Turns a Zod error into `{ field: message }`, first message per field. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "_");
    out[key] ??= issue.message;
  }
  return out;
}

/** Ballpark range for a project, or null when the business set none. */
export function estimateFor(form: SiteFormConfig, project: string): { min: number; max: number } | null {
  const p = form.projects.find((o) => o.value === project);
  if (!p || p.priceMin == null || p.priceMax == null) return null;
  return { min: p.priceMin, max: p.priceMax };
}

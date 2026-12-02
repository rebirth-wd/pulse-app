import type { SiteFormConfig } from "@rebirth-wd/shared";

/** Starter enquiry form for a newly onboarded business. Its admins tailor it in Settings (D20). */
export const STARTER_FORM: SiteFormConfig = {
  projects: [
    { value: "kitchen", label: "Kitchen" },
    { value: "bathroom", label: "Bathroom" },
    { value: "other", label: "Something else" },
  ],
  // No budget question (D66): a customer asking for a quote should not have to guess the price first.
  budgets: [],
  timings: ["As soon as possible", "In the next 3 months", "Just planning"],
  // A new business starts with a question that puts off people who are only selling (D63).
  required: ["timing"],
};

/** Australian Privacy Act consent wording, as on the demo site. */
export const starterConsent = (business: string) =>
  `I agree to ${business} collecting my details to reply to this enquiry, as set out in the privacy policy.`;

/** pk_<slug>_<6 random> within the site key format (^pk_[a-z0-9_]{8,64}$). */
export function makeSiteKey(name: string, random: () => string = () => crypto.randomUUID().replace(/-/g, "").slice(0, 6)): string {
  const slug =
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "site";
  return `pk_${slug}_${random()}`;
}

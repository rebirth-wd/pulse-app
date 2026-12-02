import { connect } from "@rebirth-wd/db";
import { provisionSite } from "@rebirth-wd/db/admin";
import { resetTestDatabase } from "@rebirth-wd/db/testing";
import { CLERK_ORG, E2E_DB, e2eServer, HOST, OTHER_ORG, SITE_KEY } from "./env";

export default async function globalSetup() {
  const { ownerUrl } = await resetTestDatabase(e2eServer(), E2E_DB);
  const owner = await connect(ownerUrl);
  try {
    await provisionSite(owner, {
      tenant: { name: "Calder + Vale", notifyEmail: "owner@calder.example", clerkOrgId: CLERK_ORG },
      site: {
        key: SITE_KEY,
        name: "Calder + Vale",
        allowedOrigins: [HOST],
        privacyUrl: `${HOST}/privacy/`,
        consentText: "I agree to Calder + Vale using my details to reply to my enquiry.",
        formConfig: {
          projects: [
            { value: "kitchen", label: "Kitchen", priceMin: 35000, priceMax: 90000 },
            { value: "bathroom", label: "Bathroom", priceMin: 28000, priceMax: 65000 },
            { value: "other", label: "Something else" },
          ],
          budgets: ["Under $30k", "$30k to $50k"],
          timings: ["As soon as possible", "Just planning"],
          reassurance: "Most bathrooms take 3 to 4 weeks.",
          // The business's own questions (D69), asked only about "Something else" so the other journeys stay as they are.
          questions: [
            { id: "room", label: "Which part of the home is it?", type: "buttons", options: ["Inside", "Outside"], required: true, projects: ["other"] },
            { id: "home", label: "What kind of home is it?", type: "dropdown", options: ["House", "Townhouse", "Unit or apartment"], projects: ["other"] },
          ],
        },
      },
    });
    // A second business, to prove the dashboard never shows one tenant's leads to another.
    await provisionSite(owner, {
      tenant: { name: "Other Reno Co", notifyEmail: "owner@other.example", clerkOrgId: OTHER_ORG },
      site: {
        key: "pk_e2e_other_0001",
        name: "Other Reno Co",
        allowedOrigins: ["https://other.example"],
        privacyUrl: "https://other.example/privacy/",
        consentText: "I agree.",
        formConfig: { projects: [{ value: "kitchen", label: "Kitchen" }], budgets: [], timings: [] },
      },
    });
  } finally {
    await owner.end();
  }
}

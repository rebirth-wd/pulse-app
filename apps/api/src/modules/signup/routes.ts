import { OperatorError, planModules, selfProvision } from "@rebirth-wd/db";
import { StartFreeRequest, type LinkState, type OnboardingPlans } from "@rebirth-wd/shared";
import { billingMode, planCatalogue } from "../../lib/plans";
import type { PulseModule } from "../../types";

/**
 * Self-serve signup (D35). A signed-in org admin whose org is not linked yet presses "Start free" and gets a new
 * tenant on the Free plan: analytics only, no site key, so it cannot take enquiries or send email. Paid plans are
 * bought later on the plan page. Linking to an existing Rebirth client still needs the operator (link-requests).
 */
export const signup: PulseModule = {
  name: "signup",
  routes(app) {
    // The plan step shown before a tenant exists: the same catalogue and prices as the plan page.
    app.get("/onboarding/plans", async (c) =>
      c.json<OnboardingPlans>({
        mode: billingMode(c.env),
        plans: planCatalogue(c.env, await planModules(await c.var.db())),
        gst: Boolean(c.env.BILLING_GST_TAX_RATE_ID?.trim()),
      }),
    );

    app.post("/onboarding/start-free", async (c) => {
      const { orgId, userId, role } = c.var.session;
      if (role !== "admin") return c.json({ error: "forbidden" }, 403);
      const parsed = StartFreeRequest.safeParse(await c.req.json().catch(() => undefined));
      if (!parsed.success) return c.json({ error: "validation" }, 422);
      try {
        // The org and user come from the verified token; the name is only a label the business can change later.
        await selfProvision(await c.var.db(), orgId, userId, parsed.data.orgName);
      } catch (e) {
        if (e instanceof OperatorError && e.code === "too_many_requests") return c.json({ error: "too_many_requests" }, 429);
        throw e;
      }
      return c.json<LinkState>({ state: "linked" }, 201);
    });
  },
};

import { orgAccess, OperatorError, requestLink } from "@rebirth-wd/db";
import { LinkRequestCreate, type LinkState } from "@rebirth-wd/shared";
import type { PulseModule } from "../../types";

/**
 * "Link this business" (D30). A signed-in org that is not linked to a tenant yet asks the operator to link it.
 * No code to copy: the org id comes from the verified session token. The operator approves in /operator.
 */
export const linkRequests: PulseModule = {
  name: "link-requests",
  routes(app) {
    const state = async (db: Parameters<typeof orgAccess>[0], orgId: string): Promise<LinkState> => {
      const a = await orgAccess(db, orgId);
      if (a.state === "linked") return { state: a.suspended ? "suspended" : "linked" };
      return { state: a.request ?? "none" };
    };

    app.get("/onboarding/link-request", async (c) => c.json<LinkState>(await state(await c.var.db(), c.var.session.orgId)));

    app.post("/onboarding/link-request", async (c) => {
      const parsed = LinkRequestCreate.safeParse(await c.req.json().catch(() => undefined));
      if (!parsed.success) return c.json({ error: "validation" }, 422);
      const { orgId, userId } = c.var.session;
      const db = await c.var.db();
      try {
        await requestLink(db, orgId, userId, parsed.data.orgName);
      } catch (e) {
        if (e instanceof OperatorError && e.code === "too_many_requests") return c.json({ error: "too_many_requests" }, 429);
        throw e;
      }
      return c.json<LinkState>(await state(db, orgId));
    });
  },
};

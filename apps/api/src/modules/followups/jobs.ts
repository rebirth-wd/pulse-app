import { inTenant, tenantsWithOverdue } from "@rebirth-wd/db";
import { withClient } from "../../lib/db";
import type { Job } from "../../lib/jobs";
import type { CronJob } from "../../types";

export const OVERDUE_AFTER_MS = 24 * 3600_000;
/** Bounded work per 15-minute tick (10 ms CPU, 50 subrequests). The rest is picked up next tick. */
export const MAX_TENANTS_PER_RUN = 10;

/** Hourly: flags `new` leads older than 24 h (shown in the dashboard) and enqueues one digest email per tenant. */
export const flagOverdueLeads: CronJob = {
  name: "followups.flag-overdue",
  async run(env, _ctx, deps, now) {
    // D45: only the first tick of each hour looks. Every look opens the database, and a look every 15 minutes
    // kept Neon awake about 8 hours a day with no traffic (100 CU-hours a month are free).
    if (now.getUTCMinutes() >= 15) return;
    const cutoff = new Date(now.getTime() - OVERDUE_AFTER_MS);
    const jobs: Job[] = await withClient(deps, env, async (c) => {
      const ids = (await tenantsWithOverdue(c, cutoff)).slice(0, MAX_TENANTS_PER_RUN);
      const out: Job[] = [];
      for (const tenantId of ids) {
        const flagged = await inTenant(c, tenantId, (r) => r.enquiries.flagOverdue(cutoff));
        if (flagged.length) out.push({ type: "email.overdue_digest", tenantId, enquiryIds: flagged.map((e) => e.id) });
      }
      return out;
    });
    if (jobs.length) await env.EMAIL_QUEUE.sendBatch(jobs.map((body) => ({ body })));
  },
};

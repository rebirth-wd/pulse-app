import { tenantsDueReport } from "@rebirth-wd/db";
import { withClient } from "../../lib/db";
import { brisbane, previousPeriod } from "../../lib/time";
import type { CronJob } from "../../types";

/** Bounded per tick (10 ms CPU, 50 subrequests). The next hourly looks pick up the rest. */
export const MAX_REPORTS_PER_RUN = 10;
/** Reports go out from 8 am Brisbane on the 1st. Days 2 and 3 are a catch-up window if the 1st was missed. */
export const isReportWindow = (now: Date) => {
  const t = brisbane(now);
  return t.day <= 3 && t.hour >= 8 && t.hour < 18;
};

/**
 * Monthly "what your site did for you" email. Rides the existing 15-minute cron (D10: one trigger). Outside the
 * window, and on all but the first tick of an hour inside it, it returns before touching the database. Tenants are due only while they have the attribution feature
 * on and no scheduled report logged for the month, so a tenant gets one report however many ticks run.
 */
export const queueMonthlyReports: CronJob = {
  name: "attribution.monthly-report",
  async run(env, _ctx, deps, now) {
    // D45: inside the window only the first tick of each hour looks, so the database is not woken every 15 minutes.
    if (!isReportWindow(now) || now.getUTCMinutes() >= 15) return;
    const period = previousPeriod(now);
    const ids = await withClient(deps, env, (c) => tenantsDueReport(c, period, MAX_REPORTS_PER_RUN));
    if (ids.length) await env.EMAIL_QUEUE.sendBatch(ids.map((tenantId) => ({ body: { type: "email.monthly_report" as const, tenantId, period, kind: "scheduled" as const } })));
  },
};

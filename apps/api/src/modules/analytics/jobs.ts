import { analyticsSourcesDue } from "@rebirth-wd/db";
import { withClient } from "../../lib/db";
import type { CronJob } from "../../types";
import { anyProvider, syncSource } from "./service";

/** Bounded work per 15-minute tick (10 ms CPU, 50 subrequests): at most 4 x 3 provider calls plus one token call. */
export const MAX_SOURCES_PER_RUN = 4;
export const MAX_DAYS_PER_RUN = 3;

/** Pulls yesterday for every connected website, then fills 90 days of history a few days per tick. */
export const syncAnalytics: CronJob = {
  name: "analytics.sync",
  async run(env, _ctx, deps) {
    if (!anyProvider(env)) return;
    await withClient(deps, env, async (c) => {
      for (const due of await analyticsSourcesDue(c, MAX_SOURCES_PER_RUN)) await syncSource(c, env, due.tenantId, due.sourceId, MAX_DAYS_PER_RUN);
    });
  },
};

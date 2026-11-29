import { Hono } from "hono";
import { API_VERSION } from "@rebirth-wd/shared";
import type { AppEnv, PulseModule } from "./types";

export function createApp(modules: PulseModule[]) {
  const app = new Hono<AppEnv>();
  const v1 = new Hono<AppEnv>();
  for (const m of modules) m.routes?.(v1);
  app.route(`/${API_VERSION}`, v1);
  app.notFound((c) => c.json({ error: "not_found" }, 404));
  return app;
}

export function createScheduled(modules: PulseModule[]): ExportedHandlerScheduledHandler<AppEnv["Bindings"]> {
  const jobs = modules.flatMap((m) => m.jobs ?? []);
  return async (_event, env, ctx) => {
    const results = await Promise.allSettled(jobs.map((j) => j.run(env, ctx)));
    results.forEach((r, i) => {
      if (r.status === "rejected") console.error(`cron job ${jobs[i]?.name} failed`, r.reason);
    });
  };
}

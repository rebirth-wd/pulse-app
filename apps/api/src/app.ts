import { Hono } from "hono";
import { API_VERSION } from "@rebirth-wd/shared";
import type { PgClient } from "@rebirth-wd/db";
import { sessionAuth } from "./lib/auth";
import { gated, loadEntitlements } from "./lib/entitlements";
import { hyperdriveDeps } from "./lib/db";
import type { Job } from "./lib/jobs";
import { reportInBackground } from "./lib/report";
import type { AppEnv, Bindings, Deps, PulseModule, QueueHandler } from "./types";

export function createApp(modules: PulseModule[], deps: Deps = hyperdriveDeps) {
  const app = new Hono<AppEnv>();

  // One lazily opened pg client per request (D3), always closed after the response.
  app.use("*", async (c, next) => {
    let client: Promise<PgClient> | undefined;
    c.set("deps", deps);
    c.set("db", () => (client ??= deps.connect(c.env)));
    try {
      await next();
    } finally {
      if (client) {
        const done = client.then((cl) => cl.end()).catch(() => {});
        try {
          c.executionCtx.waitUntil(done);
        } catch {
          await done; // no ExecutionContext (tests)
        }
      }
    }
  });

  const v1 = new Hono<AppEnv>();
  // Every Clerk-authenticated route group is guarded once here; modules only add routes (D25, D28).
  v1.use("/dashboard/*", sessionAuth("tenant"));
  v1.use("/onboarding/*", sessionAuth("org"));
  v1.use("/operator/*", sessionAuth("operator"));
  // Plans (D33): entitlements are loaded lazily; a module that `requires` a plan module gets its dashboard routes gated.
  v1.use("/dashboard/*", loadEntitlements);
  for (const m of modules) m.routes?.(m.requires ? gated(v1, m.requires) : v1);
  app.route(`/${API_VERSION}`, v1);
  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError(async (err, c) => {
    console.error("unhandled", err);
    // The route pattern, never the address: ids and search text stay out of the report (D49).
    let ctx: Pick<ExecutionContext, "waitUntil"> | undefined;
    try {
      ctx = c.executionCtx;
    } catch {
      ctx = undefined; // no ExecutionContext (tests)
    }
    await reportInBackground(ctx, c.env, err, { where: "http", tags: { route: `${c.req.method} ${c.req.routePath}` } });
    return c.json({ error: "internal" }, 500);
  });
  return app;
}

export function createScheduled(modules: PulseModule[], deps: Deps = hyperdriveDeps): ExportedHandlerScheduledHandler<Bindings> {
  const jobs = modules.flatMap((m) => m.jobs ?? []);
  return async (event, env, ctx) => {
    const now = new Date(event?.scheduledTime ?? Date.now());
    const results = await Promise.allSettled(jobs.map((j) => j.run(env, ctx, deps, now)));
    for (const [i, r] of results.entries()) {
      if (r.status !== "rejected") continue;
      console.error(`cron job ${jobs[i]?.name} failed`, r.reason);
      await reportInBackground(ctx, env, r.reason, { where: "cron", tags: { job: jobs[i]?.name ?? "unknown" } });
    }
  };
}

/** Queue failures are reported once, on this attempt (of `max_retries` 5 in wrangler.jsonc). */
const REPORT_ON_ATTEMPT = 3;

export function createQueue(modules: PulseModule[], deps: Deps = hyperdriveDeps): ExportedHandlerQueueHandler<Bindings, Job> {
  const handlers = new Map<string, QueueHandler>();
  for (const m of modules) {
    for (const [type, h] of Object.entries(m.queues ?? {})) {
      if (handlers.has(type)) throw new Error(`queue job type ${type} registered twice`);
      handlers.set(type, h as QueueHandler);
    }
  }
  // Events fan out to every subscriber, in registry order.
  const created = modules.flatMap((m) => (m.on?.["enquiry.created"] ? [m.on["enquiry.created"]] : []));
  if (created.length) {
    if (handlers.has("enquiry.created")) throw new Error("enquiry.created is an event: subscribe with `on`, not `queues`");
    handlers.set("enquiry.created", async (job, env, d) => {
      if (job.type !== "enquiry.created") return;
      for (const h of created) await h(job, env, d);
    });
  }
  return async (batch, env, ctx) => {
    for (const msg of batch.messages) {
      const h = handlers.get(msg.body?.type);
      if (!h) {
        console.error("no handler for job", msg.body?.type);
        msg.ack(); // unknown jobs would retry forever
        continue;
      }
      try {
        await h(msg.body, env, deps);
        msg.ack();
      } catch (err) {
        console.error(`job ${msg.body.type} failed (attempt ${msg.attempts})`, err);
        // A blip that a retry fixes stays quiet; the third failure is worth a person's attention (D49).
        if (msg.attempts === REPORT_ON_ATTEMPT) await reportInBackground(ctx, env, err, { where: "queue", tags: { job: msg.body.type, attempt: String(msg.attempts) } });
        msg.retry({ delaySeconds: Math.min(60 * 2 ** msg.attempts, 3600) });
      }
    }
  };
}

import type { Hono } from "hono";

/** Worker bindings. Add Hyperdrive, Queues, secrets here as modules need them. */
export type Bindings = Record<string, never>;
export type AppEnv = { Bindings: Bindings };
export type App = Hono<AppEnv>;

export interface CronJob {
  name: string;
  /** Runs on every 15-minute cron tick. Keep under the 10 ms CPU budget: enqueue, don't process. */
  run(env: Bindings, ctx: ExecutionContext): Promise<void>;
}

/** A feature module: a folder under src/modules/<name>/ plus one line in registry.ts. */
export interface PulseModule {
  name: string;
  /** Mounted under /v1. */
  routes?: (app: App) => void;
  jobs?: CronJob[];
}

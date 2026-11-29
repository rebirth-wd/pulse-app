import { createApp, createQueue, createScheduled } from "./app";
import { modules } from "./registry";
import type { Bindings } from "./types";
import type { Job } from "./lib/jobs";

const app = createApp(modules);

export default {
  fetch: app.fetch,
  scheduled: createScheduled(modules),
  queue: createQueue(modules),
} satisfies ExportedHandler<Bindings, Job>;

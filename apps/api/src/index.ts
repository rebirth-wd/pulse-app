import { createApp, createScheduled } from "./app";
import { modules } from "./registry";
import type { Bindings } from "./types";

const app = createApp(modules);

export default {
  fetch: app.fetch,
  scheduled: createScheduled(modules),
} satisfies ExportedHandler<Bindings>;

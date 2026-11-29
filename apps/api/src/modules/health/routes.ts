import { API_VERSION, type HealthResponse } from "@rebirth-wd/shared";
import type { PulseModule } from "../../types";

export const health: PulseModule = {
  name: "health",
  routes(app) {
    app.get("/health", (c) => c.json<HealthResponse>({ ok: true, version: API_VERSION }));
  },
};

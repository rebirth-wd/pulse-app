import { health } from "./modules/health/routes";
import type { PulseModule } from "./types";

/** The only place modules register routes, queue handlers and cron jobs. One line per module. */
export const modules: PulseModule[] = [health];

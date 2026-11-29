import { ai } from "./modules/ai/routes";
import { analytics } from "./modules/analytics/routes";
import { account } from "./modules/account/routes";
import { content } from "./modules/content/routes";
import { billing } from "./modules/billing/routes";
import { enquiries } from "./modules/enquiries/routes";
import { followups } from "./modules/followups/routes";
import { health } from "./modules/health/routes";
import { inbox } from "./modules/inbox/routes";
import { linkRequests } from "./modules/link-requests/routes";
import { operator } from "./modules/operator/routes";
import { sites } from "./modules/sites/routes";
import { signup } from "./modules/signup/routes";
import { notifications } from "./modules/notifications/routes";
import { unsubscribe } from "./modules/unsubscribe/routes";
import { widgetConfig } from "./modules/widget-config/routes";
import type { PulseModule } from "./types";

/** The only place modules register routes, queue handlers and cron jobs. One line per module. */
export const modules: PulseModule[] = [health, widgetConfig, enquiries, notifications, unsubscribe, followups, inbox, account, linkRequests, operator, billing, signup, sites, analytics, content, ai];

import { ai } from "./modules/ai/routes";
import { analytics } from "./modules/analytics/routes";
import { attribution } from "./modules/attribution/routes";
import { account } from "./modules/account/routes";
import { content } from "./modules/content/routes";
import { billing } from "./modules/billing/routes";
import { consent } from "./modules/consent/routes";
import { enquiries } from "./modules/enquiries/routes";
import { followups } from "./modules/followups/routes";
import { health } from "./modules/health/routes";
import { inbox } from "./modules/inbox/routes";
import { instantResponse } from "./modules/instant-response/routes";
import { linkRequests } from "./modules/link-requests/routes";
import { operator } from "./modules/operator/routes";
import { sites } from "./modules/sites/routes";
import { siteConfig } from "./modules/site-config/routes";
import { siteData } from "./modules/site-data/routes";
import { signup } from "./modules/signup/routes";
import { sms } from "./modules/sms/routes";
import { support } from "./modules/support/routes";
import { tenantFeaturesModule } from "./modules/tenant-features/routes";
import { notifications } from "./modules/notifications/routes";
import { oncall } from "./modules/oncall/routes";
import { unsubscribe } from "./modules/unsubscribe/routes";
import { widgetConfig } from "./modules/widget-config/routes";
import type { PulseModule } from "./types";

/** The only place modules register routes, queue handlers and cron jobs. One line per module. */
export const modules: PulseModule[] = [health, widgetConfig, enquiries, notifications, unsubscribe, followups, inbox, account, linkRequests, operator, billing, signup, sites, analytics, content, ai,
  // Phase 1 prototype: each is off for every business until the operator switches it on (tenant-features).
  tenantFeaturesModule, instantResponse, attribution, consent, sms,
  // D57: "Report a problem". A support channel, open to every signed-in business.
  support,
  // D60: the page behind the approve link in an on-call alert email. The agent itself runs in GitHub Actions.
  oncall,
  // D67: a website describes itself in a config file; the dashboard edits what it declared.
  siteConfig, siteData,
];

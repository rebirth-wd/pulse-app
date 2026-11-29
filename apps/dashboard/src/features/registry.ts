import type { ModuleKey } from "@rebirth-wd/shared";
import type { ComponentType } from "react";
import { Analytics } from "./analytics/Analytics";
import { Billing } from "./billing/Billing";
import { Inbox } from "./inbox/Inbox";
import { Settings } from "./settings/Settings";

/**
 * Dashboard feature modules: a folder under src/features/<name>/ plus one entry here, like the API's
 * registry.ts. The shell builds the nav and the routes from this list.
 */
export interface Feature {
  path: string;
  label: string;
  component: ComponentType;
  /** The plan module this page belongs to (D33). Without it the shell shows an upgrade card instead of the page. */
  requires?: ModuleKey;
}

export const features: Feature[] = [
  { path: "/", label: "Leads", component: Inbox, requires: "enquiries" },
  { path: "/analytics", label: "Analytics", component: Analytics, requires: "analytics" },
  { path: "/settings", label: "Settings", component: Settings, requires: "enquiries" },
  { path: "/billing", label: "Plan", component: Billing },
];

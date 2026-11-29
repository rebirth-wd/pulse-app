import type { ComponentType } from "react";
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
}

export const features: Feature[] = [
  { path: "/", label: "Leads", component: Inbox },
  { path: "/settings", label: "Settings", component: Settings },
];
